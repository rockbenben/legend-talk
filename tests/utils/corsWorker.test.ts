import worker from '../../scripts/cors-proxy-worker.js?raw';
// @ts-expect-error The copy-pasteable Cloudflare Worker is deliberately standalone JS.
import relay from '../../scripts/cors-proxy-worker.js';
import { PROVIDER_CATALOG } from '../../src/adapters/providerCatalog.generated';
import { getAllAdapters } from '../../src/adapters/registry';
import { DEFAULT_CORS_PROXY, proxyWouldServe } from '../../src/utils/prompt';

const relayRequest = (target: string, headers?: HeadersInit) =>
  new Request(DEFAULT_CORS_PROXY + '/' + target, { method: 'POST', headers, body: '{}' });

// scripts/cors-proxy-worker.js 是【唯一一份】Worker 代码：线上那台照它部署，
// README（含全部翻译）也只是链接到它。以前 18 份 README 各内嵌一份副本，
// 只改主文件而漏掉翻译，等于继续给大多数语言的读者发开放代理版。
const readmes = import.meta.glob('../../{README.md,README.zh.md,docs/i18n/README.*.md}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('CORS Worker', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['http://api.openai.com/v1/chat/completions', 400],
    ['https://127.0.0.1:11434/v1', 403],
    ['https://example.com/v1', 403],
  ])('rejects non-HTTPS or non-allowlisted targets (%s) without fetching', async (target, status) => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const result = await relay.fetch(relayRequest(target), undefined, undefined);
    expect(result.status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('can forward only the built-in relay routes used by app presets, including saved aliases', async () => {
    const upstream = vi.fn((_url: string) => new Response('data: [DONE]'));
    vi.stubGlobal('fetch', upstream);
    const adapters = new Map(getAllAdapters().map(adapter => [adapter.id, adapter]));
    const routes = PROVIDER_CATALOG.flatMap(provider => {
      const adapter = adapters.get(provider.key);
      if (!adapter || adapter.id === 'llm') return [];
      return [...provider.endpoints, ...provider.compatibilityEndpoints ?? []]
        .filter(ep => proxyWouldServe(adapter, ep.baseUrl, DEFAULT_CORS_PROXY));
    });
    expect(routes.length).toBeGreaterThan(0);
    for (const { url } of routes) {
      const result = await relay.fetch(relayRequest(url), undefined, undefined);
      expect(result.status, url).toBe(200);
      expect(upstream).toHaveBeenLastCalledWith(new URL(url).href, expect.anything());
    }
  });

  it('stores and reopens a share link without invoking the upstream relay', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const values = new Map<string, string>();
    const env = { LINKS: {
      put: async (key: string, value: string) => { values.set(key, value); },
      get: async (key: string) => values.get(key) ?? null,
    } };
    const origin = 'https://app.example';
    const payload = 'ZXhhbXBsZQ';
    const start = await relay.fetch(new Request(DEFAULT_CORS_PROXY + '/shorten', {
      method: 'POST', body: payload, headers: { origin },
    }), env, undefined);
    expect(start.status).toBe(200);
    expect(start.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    const { id } = await start.json();
    expect(id).toBeTruthy();
    const result = await relay.fetch(new Request(DEFAULT_CORS_PROXY + '/s/' + id), env, undefined);
    expect(result.status).toBe(200);
    expect(await result.text()).toBe(payload);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('短链不过期，按条数淘汰 —— 分享出去的链接不该到期自杀', () => {
    // 客户端把 内容哈希→id 缓存在 localStorage 且不带过期，所以 TTL 一到，
    // 发链接的人毫不知情地继续复用死 id，对面拿到 404。
    expect(worker).not.toContain('expirationTtl');
    expect(worker).toContain('MAX_LINKS');
    expect(worker).toContain('pruneLinks');
  });

  it('短链 id 以时间戳打头 —— 淘汰最旧那批靠的就是它', () => {
    // KV 的 list 是字典序；只有 key 按时间有序，字典序才等于时间序，
    // list 回来的头几个才真的是最旧的。改成纯随机 id 会静默失去淘汰能力：
    // 代码照跑，删掉的却是随机几条。
    expect(worker).toContain('Date.now().toString(36)');
    expect(worker).toContain('crypto.randomUUID().replace(/-/g, "")');
  });

  it.each([
    ['https://api.openai.com/v1/chat/completions', { authorization: 'Bearer mock' }],
    ['https://api.anthropic.com/v1/messages', { 'x-api-key': 'mock', 'anthropic-version': 'test', 'anthropic-dangerous-direct-browser-access': 'true' }],
    ['https://generativelanguage.googleapis.com/v1beta/models/test:streamGenerateContent?alt=sse', { 'x-goog-api-key': 'mock' }],
  ] as const)('forwards required app headers for %s but not browser credentials', async (target, headers) => {
    const upstream = vi.fn((_url: string, _init: RequestInit) => new Response('data: [DONE]'));
    vi.stubGlobal('fetch', upstream);
    const request = relayRequest(target, {
      'content-type': 'application/json', accept: 'text/event-stream', cookie: 'omit=me', origin: 'https://app.example',
      ...headers,
    } as Record<string, string>);
    const result = await relay.fetch(request, undefined, undefined);
    expect(result.status).toBe(200);
    const sent = new Headers(upstream.mock.calls[0][1].headers);
    for (const [key, value] of Object.entries(headers)) expect(sent.get(key)).toBe(value);
    expect(sent.get('content-type')).toBe('application/json');
    expect(sent.get('accept')).toBe('text/event-stream');
    expect(sent.has('cookie')).toBe(false);
    expect(sent.has('origin')).toBe(false);
    expect(result.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
  });

  it('上游失败也带 CORS 头 —— 否则浏览器只报跨域，真实原因到不了用户眼前', () => {
    expect(worker).toContain('Upstream request failed');
    expect(worker).toContain('Access-Control-Expose-Headers');
  });

  it('README 只链接、不内嵌副本', () => {
    const files = Object.entries(readmes);
    expect(files.length).toBeGreaterThanOrEqual(18);
    for (const [name, md] of files) {
      expect(md, `${name} 又内嵌了 Worker 代码`).not.toContain('ALLOWED_HOSTS');
      expect(md, `${name} 没有指向 Worker 文件的链接`).toContain('scripts/cors-proxy-worker.js');
    }
  });
});
