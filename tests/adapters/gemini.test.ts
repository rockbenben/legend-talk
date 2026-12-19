import { GeminiAdapter } from '../../src/adapters/gemini';
import { canDisableThinking, thinkingSelectValue } from '../../src/adapters/thinking';
import type { ThinkingLevel } from '../../src/types';

const adapter = new GeminiAdapter();

function sse(chunks: string[]): Response {
  const body = chunks.map((c) => `data: ${c}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/** 跑一次 chat，返回实际发出的 [url, requestInit] 与拼出的文本。 */
async function run(model: string, thinkingLevel?: ThinkingLevel, messages = [{ role: 'user' as const, content: 'hi' }]) {
  const original = globalThis.fetch;
  const fetchMock = vi.fn(async () =>
    sse([JSON.stringify({ candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] })]),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  let text = '';
  for await (const d of adapter.chat({ messages, model, apiKey: 'k', thinkingLevel })) text += d;
  globalThis.fetch = original;
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string>, text };
}

describe('GeminiAdapter', () => {
  it('reports a provider error in an otherwise successful HTTP stream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse([
      'invalid JSON',
      JSON.stringify({ error: { code: 503, message: 'Model temporarily unavailable' } }),
    ])));
    const reply = adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gemini-helium', apiKey: 'test' });
    await expect(reply.next()).rejects.toThrow('Model temporarily unavailable');
  });

  it.each(['gemma-4-31b-it', 'gemma-4-26b-a4b-it'])('shows Min for stored Gemini tiers that send minimal on %s', async (model) => {
    expect(canDisableThinking('gemini', model)).toBe(false);
    for (const tier of ['low', 'medium'] as const) {
      expect(thinkingSelectValue('gemini', 'gemini-helium', tier)).toBe(tier);
      expect(thinkingSelectValue('gemini', model, tier)).toBe('off');
      expect((await run(model, tier)).body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    }
    expect(thinkingSelectValue('gemini', model, 'high')).toBe('high');
  });

  it('走原生接口而不是 OpenAI 兼容层，认证用 x-goog-api-key 头', async () => {
    const { url, headers, body } = await run('');
    expect(adapter.defaultModel).toBe('gemini-helium');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:streamGenerateContent?alt=sse',
    );
    // 兼容层的痕迹一个都不该有
    expect(url).not.toContain('/openai');
    expect(headers['x-goog-api-key']).toBe('k');
    expect(headers.Authorization).toBeUndefined();
    // key 不进 URL：官方已撤掉 ?key=，也省得它进日志与 Referer
    expect(url).not.toContain('key=k');
  });

  it('拼接全部 text part，并跳过 thought part', async () => {
    const { text } = await run('gemini-helium');
    expect(text).toBe('ab');
  });

  it('system 走 systemInstruction；没有 system 时整个字段省略（空 text 会 400）', async () => {
    const withSys = await run('gemini-helium', 'off', [
      { role: 'system', content: 'S' } as never,
      { role: 'user', content: 'hi' },
    ]);
    expect(withSys.body.systemInstruction).toEqual({ parts: [{ text: 'S' }] });
    expect(withSys.body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);

    const noSys = await run('gemini-helium');
    expect('systemInstruction' in noSys.body).toBe(false);
  });

  it('关闭态发送该 SKU 的最低档', async () => {
    // 省略会落到服务端默认档位，用户点了「关」反而按中档计费
    const { body } = await run('gemini-helium', 'off');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    const saved = await run('gemini-4-hydrogen', 'off');
    expect(saved.url).toContain('/gemini-4-hydrogen:streamGenerateContent');
    expect(saved.body.generationConfig).toBeUndefined();
  });

  it('用户手填未知 Gemini 型号不继承 provider 档位', async () => {
    for (const level of ['auto', 'high', 'off'] as const) {
      expect((await run('gemini-experimental-whatever', level)).body.generationConfig).toBeUndefined();
    }
  });

  it('保留服务端默认的 temperature', async () => {
    const { body } = await run('gemini-helium', 'high');
    expect(body.generationConfig.temperature).toBeUndefined();
  });
});
