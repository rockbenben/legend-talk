import { OpenAICompatibleAdapter } from '../../src/adapters/openai-compatible';
import { getAdapter } from '../../src/adapters/registry';
import type { ThinkingLevel } from '../../src/types';

function mockFetchStream(chunks: string[]) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return vi.fn().mockResolvedValue({
    ok: true,
    body: stream,
  });
}

describe('OpenAICompatibleAdapter', () => {
  const adapter = new OpenAICompatibleAdapter(
    'test-provider',
    'Test Provider',
    'https://api.test.com/v1',
    [{ id: 'test-model', name: 'Test Model' }],
  );

  it('has correct metadata', () => {
    expect(adapter.id).toBe('test-provider');
    expect(adapter.name).toBe('Test Provider');
    expect(adapter.models).toHaveLength(1);
    expect(adapter.models[0].id).toBe('test-model');
  });

  it('preserves partial text and reports an upstream error delivered inside a 200 stream', async () => {
    vi.stubGlobal('fetch', mockFetchStream([
      'data: {"choices":[{"delta":{"content":"First"}}]}\n\n',
      'data: {"error":{"message":"Provider interrupted the reply"}}\n\n',
    ]));
    const reply = adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model: 'test-model', apiKey: 'test' });
    await expect(reply.next()).resolves.toEqual({ value: 'First', done: false });
    await expect(reply.next()).rejects.toThrow('Provider interrupted the reply');
  });

  it('keeps Mistral transition answer text and never streams thinking or other chunk types', async () => {
    const trace = { type: 'thinking', thinking: [{ type: 'text', text: 'hidden' }] };
    const event = (content: unknown) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    const frames = [
      event([trace]),
      event([trace, { type: 'text', text: 'First' }, { type: 'image_url', text: 'ignore' }, { type: 'text', text: 42 }]),
      event(' part'),
      'data: [DONE]\n\n',
    ];
    const collect = async (candidate: typeof adapter) => {
      vi.stubGlobal('fetch', mockFetchStream(frames));
      const parts = [];
      for await (const text of candidate.chat({ messages: [], model: 'mistral-small-latest', apiKey: 'test' })) parts.push(text);
      return parts;
    };
    try {
      expect(await collect(getAdapter('mistral') as typeof adapter)).toEqual(['First', ' part']);
      expect(await collect(adapter)).toEqual([' part']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('streams chat response tokens', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
      'data: [DONE]\n\n',
    ]);

    const tokens: string[] = [];
    for await (const token of adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'test-model',
      apiKey: 'sk-test',
    })) {
      tokens.push(token);
    }
    expect(tokens).toEqual(['Hello', ' world']);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://api.test.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-test',
        }),
      }),
    );

    globalThis.fetch = originalFetch;
  });

  it('uses CORS proxy when provided', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream([
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
    ]);

    const tokens: string[] = [];
    for await (const token of adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'test-model',
      apiKey: 'sk-test',
      corsProxy: 'https://proxy.example.com',
    })) {
      tokens.push(token);
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://proxy.example.com/https://api.test.com/v1/chat/completions',
      expect.anything(),
    );

    globalThis.fetch = originalFetch;
  });

  async function chatBody(
    adapter: OpenAICompatibleAdapter,
    model: string,
    thinkingLevel?: ThinkingLevel,
  ) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
    for await (const _ of adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model,
      apiKey: 'sk-test',
      thinkingLevel,
    })) { /* consume */ }
    const body = JSON.parse(
      (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body,
    );
    globalThis.fetch = originalFetch;
    return body;
  }

  describe('thinking wire', () => {
    it('uses one catalog policy even when the same adapter is constructed outside the registry', async () => {
      const direct = new OpenAICompatibleAdapter('grok', 'Grok', 'https://api.grok.com/v1', []);
      expect(direct.supportsThinking('grok-4.7')).toBe(true);
      expect(await chatBody(direct, 'grok-4.7')).toHaveProperty('reasoning_effort', 'low');
      expect(await chatBody(direct, 'grok-4.7', 'high')).toHaveProperty('reasoning_effort', 'high');
      const custom = direct.withBaseUrl('https://gateway.example/v1');
      expect(custom.supportsThinking('grok-4.7')).toBe(false);
      expect(await chatBody(custom, 'grok-4.7', 'high')).not.toHaveProperty('reasoning_effort');
      expect(await chatBody(direct, 'unknown-model', 'off')).not.toHaveProperty('reasoning_effort');
    });

    it('prefixes HTTP failures with the status code', async () => {
      const adapter = new OpenAICompatibleAdapter('p', 'P', 'https://api.p.com/v1', [{ id: 'm', name: 'M' }]);
      // An origin/WAF block answers with HTML, so the body carries no code — the
      // prefix is what lets the UI offer "route through the proxy" instead of a
      // dead-end error.
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
        new Response('<html>Forbidden</html>', { status: 403, statusText: 'Forbidden' }),
      ));
      await expect(async () => {
        for await (const _ of adapter.chat({ messages: [], model: 'm', apiKey: 'k' })) { /* drain */ }
      }).rejects.toThrow(/^\[403\]/);
    });
  });

  it('throws on non-ok response', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
    });

    const gen = adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'test-model',
      apiKey: 'bad-key',
    });
    await expect(gen.next()).rejects.toThrow('Unauthorized');

    globalThis.fetch = originalFetch;
  });

  describe('sessionHeader handling', () => {
    it('sends sessionHeader when declared, preserves explicit sessionId, and generates distinct IDs otherwise', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      const goAdapter = new OpenAICompatibleAdapter(
        'opencodeGo',
        'OpenCode Go',
        'https://opencode.ai/zen/go/v1',
        [{ id: 'mimo-v2.6-flash', name: 'MiMo' }],
        { sessionHeader: 'x-opencode-session' },
      );

      for await (const _ of goAdapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-go',
        sessionId: 'conv-123',
      })) { /* consume */ }
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session']).toBe('conv-123');

      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      for await (const _ of goAdapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-go',
      })) { /* consume */ }
      const auto1 = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session'];

      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      for await (const _ of goAdapter.chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-go',
      })) { /* consume */ }
      const auto2 = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session'];

      expect(auto1).toBeTruthy();
      expect(auto2).toBeTruthy();
      expect(auto1).not.toBe(auto2);

      globalThis.fetch = originalFetch;
    });

    it('resolves sessionHeader by URL on Custom llm.withBaseUrl for OpenCode Go and omits it for Console', async () => {
      const originalFetch = globalThis.fetch;
      const custom = getAdapter('llm') as OpenAICompatibleAdapter;

      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      for await (const _ of custom.withBaseUrl('https://opencode.ai/zen/go/v1').chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-go',
      })) { /* consume */ }
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session']).toBeTruthy();

      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      for await (const _ of custom.withBaseUrl('https://opencode.ai/zen/v1').chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-zen',
      })) { /* consume */ }
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session']).toBeUndefined();

      globalThis.fetch = mockFetchStream(['data: [DONE]\n\n']);
      for await (const _ of custom.withBaseUrl('https://opencode.ai/zen/go/v1/chat/completions').chat({
        messages: [{ role: 'user', content: 'hi' }],
        model: 'mimo-v2.6-flash',
        apiKey: 'sk-go',
      })) { /* consume */ }
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('https://opencode.ai/zen/go/v1/chat/completions');
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers['x-opencode-session']).toBeTruthy();

      globalThis.fetch = originalFetch;
    });
  });
});
