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
    const TT = {
      off: { thinking: { type: 'disabled' } },
      low: { thinking: { type: 'enabled' } },
      medium: { thinking: { type: 'enabled' } },
      high: { thinking: { type: 'enabled' } },
    };
    const adapter = new OpenAICompatibleAdapter(
      'tt', 'TT', 'https://api.tt.com/v1',
      [
        { id: 'cap', name: 'Capable', thinkingWire: TT },
        // 没有 thinkingWire = 这个 SKU 一个思考参数都不该发（已知不思考，
        // 或这家没有已知形态）。
        { id: 'plain', name: 'Plain' },
      ],
      { fallbackThinkingWire: TT },
    );

    it('按档位取对应的 wire 条目', async () => {
      expect((await chatBody(adapter, 'cap', 'high')).thinking).toEqual({ type: 'enabled' });
      expect((await chatBody(adapter, 'cap', 'low')).thinking).toEqual({ type: 'enabled' });
    });

    it('关闭态发显式 disable —— 服务端默认开着思考时，省略等于按推理静默计费', async () => {
      expect((await chatBody(adapter, 'cap')).thinking).toEqual({ type: 'disabled' });
    });

    it('没有 thinkingWire 的 SKU 一个参数都不发', async () => {
      expect((await chatBody(adapter, 'plain', 'high')).thinking).toBeUndefined();
      expect((await chatBody(adapter, 'plain')).thinking).toBeUndefined();
    });

    it('用户手填的未列出 SKU 默认 auto 不发思考参数，显式 off 时退到 provider 级形态', async () => {
      expect((await chatBody(adapter, 'mystery', 'low')).thinking).toEqual({ type: 'enabled' });
      expect((await chatBody(adapter, 'mystery')).thinking).toBeUndefined();
      expect((await chatBody(adapter, 'mystery', 'auto')).thinking).toBeUndefined();
      expect((await chatBody(adapter, 'mystery', 'off')).thinking).toEqual({ type: 'disabled' });
    });

    it('provider 没有 fallback 时，未列出 SKU 也不发 —— 形态未知别乱猜', async () => {
      const bare = new OpenAICompatibleAdapter(
        'b', 'B', 'https://api.b.com/v1', [{ id: 'm', name: 'M' }],
      );
      expect((await chatBody(bare, 'mystery', 'high')).thinking).toBeUndefined();
    });

    it('缺 off 键 = 关闭态不发（厂商没有关闭值时由最低档承担）', async () => {
      const noOff = new OpenAICompatibleAdapter(
        'n', 'N', 'https://api.n.com/v1',
        [{ id: 'm', name: 'M', thinkingWire: { low: { reasoning_effort: 'low' }, high: { reasoning_effort: 'high' } } }],
      );
      expect((await chatBody(noOff, 'm', 'high')).reasoning_effort).toBe('high');
      expect((await chatBody(noOff, 'm')).reasoning_effort).toBeUndefined();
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

    // 形态不再由本地映射表决定，而是随目录逐 SKU 下发。所以这里直接拿【真实
    // provider】断言 —— 既验证接线，也验证目录数据本身，且不可能与上游分叉。
    it('真实 provider 的思考参数取自目录', async () => {
      const cases: Array<[string, string, ThinkingLevel | undefined, Record<string, unknown>]> = [
        // xAI 无关闭值（官方明写 reasoning cannot be disabled）→ 在册型号关闭态发最低档
        ['grok', 'grok-4.7', undefined, { reasoning_effort: 'low' }],
        ['grok', 'grok-4.7', 'medium', { reasoning_effort: 'medium' }],
        // 未在册的手填变体：省略/auto 不发思考参数，显式 off 退回 provider 级形态
        ['grok', 'grok-4.6', 'off', { reasoning_effort: 'low' }],
        ['grok', 'grok-4.6', 'medium', { reasoning_effort: 'medium' }],
        // Cohere 的推理 SKU 服务端默认开 → 关闭态发显式 none
        ['cohere', 'command-a-reasoning-08-2025', undefined, { reasoning_effort: 'none' }],
        // 千帆未在册旧名同理，显式 off 用 enable_thinking 家族
        ['qianfan', 'ernie-5.0-thinking-latest', 'off', { enable_thinking: false }],
        // MiniMax M4 走自适应推理 + reasoning_effort
        ['minimax', 'MiniMax-M4', undefined, { thinking: { type: 'adaptive' }, reasoning_effort: 'low' }],
        ['minimax', 'MiniMax-M4', 'high', { thinking: { type: 'adaptive' }, reasoning_effort: 'high' }],
        // 同一家逐 SKU 形态不同 —— 以及 thinkingWireIf 命中的手填变体
        ['moonshot', 'kimi-k3', undefined, { reasoning_effort: 'low' }],
        ['moonshot', 'kimi-k3-20991231', 'high', { reasoning_effort: 'high' }],
        ['moonshot', 'kimi-k2.6', 'off', { thinking: { type: 'disabled' } }],
        // TokenHub 逐型号形态（2026-10-21 按官方逐型号表重做）：关得掉的只发一个开关；
        // 关不掉（官方 enabled（不支持关闭））→ 只发最低档 effort；glm-5.4 接替 glm-5.3。
        ['tokenhub', 'hy3', undefined, { thinking: { type: 'disabled' } }],
        ['tokenhub', 'hy3', 'high', { thinking: { type: 'enabled' } }],
        ['tokenhub', 'glm-5.4', undefined, { reasoning_effort: 'low' }],
        ['tokenhub', 'glm-5.3-20991231', 'off', { reasoning_effort: 'low' }],
        ['tokenhub', 'kimi-k3', 'high', { reasoning_effort: 'high' }],
        // 阿里百炼的 glm-5.4（接替 glm-5.3）是「仅思考模式」：关闭态发最低档，不发 enable_thinking:false
        // （官方两页对 false 的后果口径不一 ⇒ 两种口径下都别发 false）
        ['alibaba', 'glm-5.4', undefined, { reasoning_effort: 'low' }],
      ];
      for (const [provider, model, level, expected] of cases) {
        const a = getAdapter(provider);
        expect(a, `${provider} 不存在`).toBeDefined();
        const body = await chatBody(a as OpenAICompatibleAdapter, model, level);
        for (const [k, v] of Object.entries(expected)) {
          expect(body[k], `${provider}/${model} @${level ?? 'off'} 的 ${k}`).toEqual(v);
        }
      }
      // 未在册型号在 auto/默认态下省略 thinking 参数（即便命中 thinkingWireIf 或 fallback）
      for (const [provider, model] of [
        ['grok', 'grok-4.6'],
        ['moonshot', 'kimi-k3-20991231'],
        ['tokenhub', 'glm-5.3-20991231'],
      ] as const) {
        const a = getAdapter(provider) as OpenAICompatibleAdapter;
        const body = await chatBody(a, model);
        expect(body.thinking, `${provider}/${model} @auto`).toBeUndefined();
        expect(body.reasoning_effort, `${provider}/${model} @auto`).toBeUndefined();
      }
    });

    it('目录未给形态的 SKU 一个思考参数都不发', async () => {
      // tokenhub 的 deepseek-v4.1-flash / mimo-v2.6-pro：官方三处思考文档
      // （1823/131208 两张表 + 1823/132248）都没有它们 ⇒ 目录不给形态 ⇒ 一个参数都不发。
      // （tokenhub 的其余在册型号【有】形态了 —— 见上面那条「真实 provider 的思考参数取自目录」。）
      for (const model of ['deepseek-v4.1-flash', 'mimo-v2.6-pro']) {
        const body = await chatBody(getAdapter('tokenhub') as OpenAICompatibleAdapter, model, 'high');
        expect(body.thinking, model).toBeUndefined();
        expect(body.reasoning_effort, model).toBeUndefined();
        expect(body.enable_thinking, model).toBeUndefined();
      }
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
