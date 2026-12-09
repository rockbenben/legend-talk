import { GeminiAdapter } from '../../src/adapters/gemini';
import { findProvider } from '../../src/adapters/providerCatalog.generated';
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
    const reply = adapter.chat({ messages: [{ role: 'user', content: 'hi' }], model: 'gemini-4-hydrogen', apiKey: 'test' });
    await expect(reply.next()).rejects.toThrow('Model temporarily unavailable');
  });

  it.each(['gemma-4-31b-it', 'gemma-4-26b-a4b-it'])('shows Min for stored Gemini tiers that send minimal on %s', async (model) => {
    expect(canDisableThinking('gemini', model)).toBe(false);
    for (const tier of ['low', 'medium'] as const) {
      expect(thinkingSelectValue('gemini', 'gemini-4-hydrogen', tier)).toBe(tier);
      expect(thinkingSelectValue('gemini', model, tier)).toBe('off');
      expect((await run(model, tier)).body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    }
    expect(thinkingSelectValue('gemini', model, 'high')).toBe('high');
  });

  it('走原生接口而不是 OpenAI 兼容层，认证用 x-goog-api-key 头', async () => {
    const { url, headers } = await run('gemini-4-hydrogen');
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse',
    );
    // 兼容层的痕迹一个都不该有
    expect(url).not.toContain('/openai');
    expect(headers['x-goog-api-key']).toBe('k');
    expect(headers.Authorization).toBeUndefined();
    // key 不进 URL：官方已撤掉 ?key=，也省得它进日志与 Referer
    expect(url).not.toContain('key=k');
  });

  it('拼接全部 text part，并跳过 thought part', async () => {
    const { text } = await run('gemini-4-hydrogen');
    expect(text).toBe('ab');
  });

  it('system 走 systemInstruction；没有 system 时整个字段省略（空 text 会 400）', async () => {
    const withSys = await run('gemini-4-hydrogen', 'off', [
      { role: 'system', content: 'S' } as never,
      { role: 'user', content: 'hi' },
    ]);
    expect(withSys.body.systemInstruction).toEqual({ parts: [{ text: 'S' }] });
    expect(withSys.body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);

    const noSys = await run('gemini-4-hydrogen');
    expect('systemInstruction' in noSys.body).toBe(false);
  });

  it('关闭态发送该 SKU 的最低档', async () => {
    // 省略会落到服务端默认档位，用户点了「关」反而按中档计费
    const { body } = await run('gemini-4-hydrogen', 'off');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    // 3.5 系多一档 minimal，最低档就不同
    const lite = await run('gemini-3.5-flash-lite', 'off');
    expect(lite.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
  });

  it('该 SKU 不收的档位降到不高于所选的最高档 —— 发枚举外的值是确定性 400', async () => {
    expect((await run('gemini-4-hydrogen', 'high')).body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
    expect((await run('gemini-3.5-flash-lite', 'medium')).body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'medium' });
  });

  it('用户手填的未列出 SKU 默认 auto 省略思考参数；显式挡位退到 provider 级形态', async () => {
    expect((await run('gemini-experimental-whatever')).body.generationConfig).toBeUndefined();
    expect((await run('gemini-experimental-whatever', 'auto')).body.generationConfig).toBeUndefined();
    const { body } = await run('gemini-experimental-whatever', 'high');
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
    expect((await run('gemini-experimental-whatever', 'off')).body.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'low',
    });
  });

  it('保留服务端默认的 temperature', async () => {
    const { body } = await run('gemini-4-hydrogen', 'high');
    expect(body.generationConfig.temperature).toBeUndefined();
  });

  it('模型清单与链接取自目录，不再手抄', async () => {
    expect(adapter.models.map(({ id }) => id)).toEqual(findProvider('gemini')?.models.map(({ id }) => id));
    // docs 链接随上游目录走：2026-11-11 Google 文档从 ai.google.dev 迁到
    // aistudio.google.com，写死域名会让这条「不再手抄」的测试自己先挂掉。
    // 断言「等于目录里那条」才是这条测试真正要守的不变量。
    expect(adapter.docsUrl).toBe(findProvider('gemini')?.docs);
    expect(adapter.docsUrl).toMatch(/^https:\/\//);
    expect(adapter.apiKeyUrl).toContain('aistudio.google.com');
  });
});
