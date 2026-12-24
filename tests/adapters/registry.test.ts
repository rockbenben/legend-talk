import { getAdapter, getAllAdapters, PROVIDER_ID_MIGRATIONS, PROXY_BY_DEFAULT } from '../../src/adapters/registry';
import { PROVIDER_CATALOG } from '../../src/adapters/providerCatalog.generated';

describe('PROVIDER_ID_MIGRATIONS', () => {
  it('每个 target 都是现存的 adapter id，每个 key 都已不存在', () => {
    const live = new Set(getAllAdapters().map((a) => a.id));
    for (const [from, to] of Object.entries(PROVIDER_ID_MIGRATIONS)) {
      expect(live.has(to), `${from}→${to}：目标 provider 不存在`).toBe(true);
      expect(live.has(from), `${from} 仍是现存 provider，不该出现在改名表里`).toBe(false);
    }
  });
});

describe('PROXY_BY_DEFAULT', () => {
  // 目录里标了 directBlocked 的 provider，浏览器直连当前就是不通的。收录了却
  // 不默认开代理，用户第一次用它就是「怎么发都失败、界面说不清原因」——
  // 加 opencode 时正好踩过。
  it('收录了的 directBlocked provider 一律默认走代理', () => {
    const missing = PROVIDER_CATALOG.filter(
      (p) => p.directBlocked && getAdapter(p.key) && !PROXY_BY_DEFAULT[p.key],
    ).map((p) => p.key);
    expect(missing, `这些 provider 直连已坏但没默认开代理：${missing.join(', ')}`).toEqual([]);
  });

  it('表里的每一项都真的是现存 provider', () => {
    for (const key of Object.keys(PROXY_BY_DEFAULT)) {
      expect(getAdapter(key), `${key} 不是现存 provider`).toBeDefined();
    }
  });
});

describe('adapter registry', () => {
  it('keeps custom gateways selectable without guessing their model list', () => {
    expect(getAdapter('llm')?.models).toEqual([]);
  });

  // hidden 只是【默认选择器过滤】：条目照样注册、照样能解析 —— 已选中它的存档、
  // 导入的设置、按 id 显式获取都必须工作。UI 自己负责在列选项时过滤。
  it('两个 Coding Plan 标了 hidden，其余条目不标；hidden 不影响解析', () => {
    for (const id of ['volcengine', 'alibaba']) {
      const adapter = getAdapter(id);
      expect(adapter, `${id} 必须存在`).toBeDefined();
      expect(adapter!.hidden, `${id} 应默认隐藏`).toBe(true);
    }
    const hiddenOthers = getAllAdapters().filter((a) => a.hidden && a.id !== 'volcengine' && a.id !== 'alibaba');
    expect(hiddenOthers.map((a) => a.id)).toEqual([]);
  });

  it('returns undefined for unknown id', () => {
    expect(getAdapter('nonexistent')).toBeUndefined();
  });

});

import { catalogEndpointResources } from '../../src/adapters/endpoints';

it('uses the selected official endpoint for documentation and key links', () => {
  const provider = PROVIDER_CATALOG.find(p => p.endpoints.some(e => e.apiKeyUrl))!;
  const endpoint = provider.endpoints.find(e => e.apiKeyUrl)!;
  expect(catalogEndpointResources(provider.key, endpoint.baseUrl)).toEqual({ docs: endpoint.docs ?? provider.docs, apiKeyUrl: endpoint.apiKeyUrl });
  expect(catalogEndpointResources(provider.key, 'https://unknown.example/v1')).toBeUndefined();
});
