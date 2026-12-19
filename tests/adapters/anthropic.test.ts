import { AnthropicAdapter } from '../../src/adapters/anthropic';
import type { ThinkingLevel } from '../../src/types';
import { probeConnection } from '../../src/utils/prompt';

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
  return vi.fn().mockResolvedValue({ ok: true, body: stream });
}

describe('AnthropicAdapter', () => {
  const adapter = new AnthropicAdapter();

  it('surfaces HTTP-success stream errors in chat and connection tests', async () => {
    const error = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
    const provider = { adapter, model: 'test-model', apiKey: 'test-key', lang: 'en', corsProxy: undefined, thinkingLevel: 'off' as const };
    vi.stubGlobal('fetch', mockFetchStream([error]));
    await expect(probeConnection(provider)).rejects.toThrow('Overloaded');
    vi.stubGlobal('fetch', mockFetchStream([
      'data: {"type":"content_block_delta","delta":{"text":"Partial"}}\n\n',
      error,
    ]));
    const stream = adapter.chat({ ...provider, messages: [{ role: 'user', content: 'Topic' }] });
    await expect(stream.next()).resolves.toMatchObject({ value: 'Partial' });
    await expect(stream.next()).rejects.toThrow('Overloaded');
  });

  it('has correct metadata', () => {
    expect(adapter.id).toBe('claude');
    expect(adapter.name).toBe('Anthropic');
    expect(adapter.models.length).toBeGreaterThan(0);
  });

  it('extracts system message and streams response', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream([
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" there"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);

    const tokens: string[] = [];
    for await (const token of adapter.chat({
      messages: [
        { role: 'system', content: 'You are helpful' },
        { role: 'user', content: 'hi' },
      ],
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-test',
    })) {
      tokens.push(token);
    }
    expect(tokens).toEqual(['Hello', ' there']);

    const callBody = JSON.parse(
      (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body,
    );
    expect(callBody.system).toBe('You are helpful');
    expect(callBody.messages).toEqual([{ role: 'user', content: 'hi' }]);

    globalThis.fetch = originalFetch;
  });

  it('sends correct headers', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream([
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);

    for await (const _ of adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-test',
    })) {
      // consume
    }

    const callHeaders = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].headers;
    expect(callHeaders['x-api-key']).toBe('sk-ant-test');
    expect(callHeaders['anthropic-version']).toBe('2023-06-01');
    expect(callHeaders['anthropic-dangerous-direct-browser-access']).toBe('true');

    globalThis.fetch = originalFetch;
  });

  async function chatBody(model: string, thinkingLevel?: ThinkingLevel) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mockFetchStream([
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    for await (const _ of adapter.chat({
      messages: [{ role: 'user', content: 'hi' }],
      model,
      apiKey: 'sk-ant-test',
      thinkingLevel,
    })) { /* consume */ }
    const body = JSON.parse(
      (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body,
    );
    globalThis.fetch = originalFetch;
    return body;
  }

  it('caps max_tokens at 64K for Sonnet 5 with adaptive thinking', async () => {
    const body = await chatBody('claude-sonnet-5', 'medium');
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body.max_tokens).toBe(64000);
  });

  it('preserves the legacy Haiku snapshot without inventing a budget', async () => {
    const body = await chatBody('claude-haiku-4-5-20251001', 'high');
    expect(body.model).toBe('claude-haiku-4-5-20251001');
    expect(body.thinking).toBeUndefined();
    expect(body.max_tokens).toBe(64000);
  });

  it('defaults unlisted models to Auto (omits thinking) and sends explicit disabled when thinking is off', async () => {
    const autoBody = await chatBody('claude-sonnet-5');
    expect(autoBody.thinking).toBeUndefined();
    expect(autoBody.output_config).toBeUndefined();

    const offBody = await chatBody('claude-sonnet-5', 'off');
    expect(offBody.thinking).toEqual({ type: 'disabled' });
    expect(offBody.output_config).toBeUndefined();

    const listedDefaultOff = await chatBody('claude-haiku-5-5');
    expect(listedDefaultOff.thinking).toEqual({ type: 'disabled' });
  });
});
