import { PROVIDER_CATALOG } from '../../src/adapters/providerCatalog.generated';
import { useSettingsStore, PROVIDER_KEYED_FIELDS } from '../../src/stores/settings';
import { PROVIDER_ID_MIGRATIONS, PROXY_BY_DEFAULT, getAdapter } from '../../src/adapters/registry';
import * as registry from '../../src/adapters/registry';
import { resolveProvider, DEFAULT_CORS_PROXY } from '../../src/utils/prompt';
import { prepareSettingsImport } from '../../src/utils/settingsSync';

beforeEach(() => {
  useSettingsStore.setState(useSettingsStore.getInitialState());
  localStorage.clear();
});

describe('settingsStore', () => {
  it('discards retired round counts from saved settings and imports without affecting the other fields', async () => {
    const legacy = { theme: 'dark', roundtableRounds: 1 };
    localStorage.setItem('legend-talk-settings', JSON.stringify({ version: 4, state: legacy }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark' });
    expect(useSettingsStore.getState()).not.toHaveProperty('roundtableRounds');
    expect(prepareSettingsImport(legacy, {}, useSettingsStore.getState()).next).not.toHaveProperty('roundtableRounds');
  });
  it.each([
    ['grok', 'grok-4.6', 'https://api.x.ai/v1', 'medium', 'medium'],
    ['opencodeZen', 'deepseek-v4.1-flash', 'https://opencode.ai/zen/v1', 'high', 'high'],
  ] as const)('replays a v4 %s configuration through its original relay target', async (id, model, address, level, effort) => {
    const legacy = { defaultProvider: id, defaultModel: model, thinkingLevel: level,
      apiKeys: { [id]: 'mock' }, baseUrlByProvider: { [id]: address }, corsEnabled: { [id]: true } };
    localStorage.setItem('legend-talk-settings', JSON.stringify({ version: 4, state: legacy }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState()).toMatchObject(legacy);
    const cfg = resolveProvider()!;
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(
      'data: {"choices":[{"delta":{"content":"ok"}}]}\\n\\ndata: [DONE]\\n\\n', { status: 200 }
    ));
    vi.stubGlobal('fetch', fetchMock);
    try {
      for await (const _part of cfg.adapter.chat({ messages: [], ...cfg })) { /* consume stream */ }
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toBe(DEFAULT_CORS_PROXY + '/' + address + '/chat/completions');
      expect(JSON.parse(req.body as string)).toMatchObject({ model, reasoning_effort: effort });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['https://opencode.ai/zen/go/v1', 'https://opencode.ai/inference/go/openai/v1'])(
    'preserves Go session headers for saved Custom %s configuration',
    async (address) => {
      localStorage.setItem('legend-talk-settings', JSON.stringify({ version: 4, state: {
        defaultProvider: 'llm', defaultModel: 'mimo-v2.6-flash', customBaseUrl: address,
        apiKeys: { llm: 'mock' },
      } }));
      await useSettingsStore.persist.rehydrate();
      const cfg = resolveProvider()!;
      const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('data: [DONE]'));
      vi.stubGlobal('fetch', fetchMock);
      try {
        for await (const _part of cfg.adapter.chat({ messages: [], ...cfg, sessionId: 'old-room' })) { /* consume */ }
        const [url, req] = fetchMock.mock.calls[0];
        expect(url).toBe(address + '/chat/completions');
        expect(new Headers(req.headers).get('x-opencode-session')).toBe('old-room');
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
  it('preserves saved Claude relay for the official root and sends native thinking to /v1/messages', async () => {
    const legacy = { defaultProvider: 'claude', defaultModel: 'claude-sonnet-5-5', thinkingLevel: 'high',
      apiKeys: { claude: 'mock' }, baseUrlByProvider: { claude: 'https://api.anthropic.com' },
      corsEnabled: { claude: true } };
    localStorage.setItem('legend-talk-settings', JSON.stringify({ version: 4, state: legacy }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState()).toMatchObject(legacy);
    const cfg = resolveProvider()!;
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('data: [DONE]'));
    vi.stubGlobal('fetch', fetchMock);
    try {
      for await (const _part of cfg.adapter.chat({ messages: [], ...cfg })) { /* consume */ }
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toBe(DEFAULT_CORS_PROXY + '/https://api.anthropic.com/v1/messages');
      expect(JSON.parse(req.body as string)).toMatchObject({
        thinking: { type: 'adaptive' }, output_config: { effort: 'high' },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([3, 4])('rehydrates a v%s AtlasCloud account after its adapter is retired', async version => {
    const lookup = getAdapter;
    const spy = vi.spyOn(registry, 'getAdapter').mockImplementation(id => id === 'atlascloud' ? undefined : lookup(id));
    try {
      localStorage.setItem('legend-talk-settings', JSON.stringify({
        version,
        state: { defaultProvider: 'atlascloud', defaultModel: 'old-model', apiKeys: { atlascloud: 'old-key' }, theme: 'dark' },
      }));
      await useSettingsStore.persist.rehydrate();
      expect(useSettingsStore.getState()).toMatchObject({
        defaultProvider: 'deepseek', defaultModel: lookup('deepseek')?.defaultModel,
        apiKeys: { atlascloud: 'old-key' }, theme: 'dark',
      });
      expect(JSON.parse(localStorage.getItem('legend-talk-settings')!).version).toBe(4);
    } finally {
      spy.mockRestore();
    }
  });
  it('has correct default values', () => {
    const state = useSettingsStore.getState();
    expect(state.apiKeys).toEqual({});
    expect(state.defaultProvider).toBe('deepseek');
    expect(state.defaultModel).toBe(PROVIDER_CATALOG.find(p => p.key === 'deepseek')?.defaultModel); // 目录默认(曾为手抄死串 deepseek-v4-flash,见 settings.ts 注释)
    expect(state.theme).toBe('light');
    expect(state.corsProxy).toBe('https://cors.api2026.workers.dev');
  });

  it('sets and retrieves API key', () => {
    useSettingsStore.getState().setApiKey('openai', 'sk-test-123');
    expect(useSettingsStore.getState().apiKeys.openai).toBe('sk-test-123');
  });

  it('sets default provider and model', () => {
    useSettingsStore.getState().setDefaultProvider('claude');
    useSettingsStore.getState().setDefaultModel('claude-sonnet-4-20250514');
    expect(useSettingsStore.getState().defaultProvider).toBe('claude');
    expect(useSettingsStore.getState().defaultModel).toBe('claude-sonnet-4-20250514');
  });

  it('toggles theme', () => {
    useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState().theme).toBe('dark');
    useSettingsStore.getState().setTheme('light');
    expect(useSettingsStore.getState().theme).toBe('light');
  });

  it('sets CORS proxy', () => {
    useSettingsStore.getState().setCorsProxy('https://proxy.example.com');
    expect(useSettingsStore.getState().corsProxy).toBe('https://proxy.example.com');
  });

  it('clears all API keys', () => {
    useSettingsStore.getState().setApiKey('openai', 'sk-1');
    useSettingsStore.getState().setApiKey('claude', 'sk-2');
    useSettingsStore.getState().clearApiKeys();
    expect(useSettingsStore.getState().apiKeys).toEqual({});
  });

  it('has correct default thinkingLevel', () => {
    const state = useSettingsStore.getState();
    expect(state.thinkingLevel).toBe('off');
  });

  it('setThinkingLevel works for all values', () => {
    const levels: Array<'auto' | 'off' | 'low' | 'medium' | 'high'> = ['auto', 'off', 'low', 'medium', 'high'];
    for (const level of levels) {
      useSettingsStore.getState().setThinkingLevel(level);
      expect(useSettingsStore.getState().thinkingLevel).toBe(level);
    }
  });

  it('switches thinkingLevel between off and auto when crossing listed vs custom models', () => {
    const s = () => useSettingsStore.getState();
    s().setThinkingLevel('high');
    s().setDefaultModel('my-custom-model');
    expect(s().thinkingLevel).toBe('auto');
    expect(s().thinkingByProvider.deepseek).toBe('auto');
    s().setDefaultModel('deepseek-v4-pro');
    expect(s().thinkingLevel).toBe('off');
    expect(s().thinkingByProvider.deepseek).toBe('off');
  });

  describe('per-provider memory', () => {
    it('restores the last model chosen on each provider when switching back', () => {
      const s = () => useSettingsStore.getState();
      s().setDefaultModel('deepseek-v4-pro');
      s().setDefaultProvider('claude');
      s().setDefaultModel('claude-sonnet-5');
      s().setDefaultProvider('deepseek');
      expect(s().defaultModel).toBe('deepseek-v4-pro');
      s().setDefaultProvider('claude');
      expect(s().defaultModel).toBe('claude-sonnet-5');
    });

    it('uses the catalog default on first visit to a provider', () => {
      useSettingsStore.getState().setDefaultProvider('zhipu');
      expect(useSettingsStore.getState().defaultModel).toBe('glm-5.3-flash');
    });

    it('snapshots legacy active model even if it was never set through the setter', () => {
      // Simulates state persisted before the memory maps existed.
      useSettingsStore.setState({ defaultProvider: 'openai', defaultModel: 'gpt-5.6-luna', modelByProvider: {} });
      const s = () => useSettingsStore.getState();
      s().setDefaultProvider('claude');
      s().setDefaultProvider('openai');
      expect(s().defaultModel).toBe('gpt-5.6-luna');
    });

    it('remembers thinking level per provider, inheriting on first visit', () => {
      const s = () => useSettingsStore.getState();
      s().setThinkingLevel('high');
      s().setDefaultProvider('claude');
      expect(s().thinkingLevel).toBe('high'); // first visit inherits
      s().setThinkingLevel('off');
      s().setDefaultProvider('deepseek');
      expect(s().thinkingLevel).toBe('high');
      s().setDefaultProvider('claude');
      expect(s().thinkingLevel).toBe('off');
    });

    it('imports per-provider memory without touching active values', () => {
      const s = () => useSettingsStore.getState();
      s().setDefaultModel('deepseek-v4-pro');
      const { next } = prepareSettingsImport({
        modelByProvider: { openai: 'gpt-5.6' }, thinkingByProvider: { openai: 'medium' },
      }, {}, s());
      useSettingsStore.setState(next);
      expect(s().defaultModel).toBe('deepseek-v4-pro');
      expect(s().modelByProvider.openai).toBe('gpt-5.6');
      s().setDefaultProvider('openai');
      expect(s().defaultModel).toBe('gpt-5.6');
      expect(s().thinkingLevel).toBe('medium');
    });

    // Regression: applyConfig must merge imported memory AFTER the provider switch,
    // else setDefaultProvider's snapshot of the pre-import active model clobbers the
    // imported value for the device's currently-active provider. This models that
    // correct order (switch away from deepseek, then merge deepseek's imported model).
    it('imported memory for the pre-import active provider survives the switch snapshot', () => {
      const s = () => useSettingsStore.getState();
      // Local device: on deepseek with the catalog default active.
      expect(s().defaultProvider).toBe('deepseek');
      expect(s().defaultModel).toBe(PROVIDER_CATALOG.find(p => p.key === 'deepseek')?.defaultModel);
      const { next } = prepareSettingsImport({
        defaultProvider: 'openai', defaultModel: 'gpt-5.6',
        modelByProvider: { deepseek: 'deepseek-v4-pro', openai: 'gpt-5.6' },
      }, {}, s());
      useSettingsStore.setState(next);
      // Switching back to deepseek must show the imported model, not the local one.
      s().setDefaultProvider('deepseek');
      expect(s().defaultModel).toBe('deepseek-v4-pro');
    });
  });

  it('PROVIDER_KEYED_FIELDS 与 store 上真正以 provider id 为键的表一致', () => {
    const s = useSettingsStore.getInitialState() as unknown as Record<string, unknown>;
    // ① 列出来的必须真的存在且是对象 —— 手写字段名错过一次（providerBaseUrl）
    for (const f of PROVIDER_KEYED_FIELDS) {
      expect(s[f], `${f} 不在 store 上`).toBeTypeOf('object');
    }
    // ② store 上以 provider id 为键的表不能有漏网的：默认值里带 provider 键的
    //    只有 corsEnabled，其余默认空对象，所以这里按「Record 型字段」反查。
    const recordFields = Object.keys(s).filter(
      (k) => s[k] !== null && typeof s[k] === 'object' && !Array.isArray(s[k]),
    );
    expect(new Set(recordFields)).toEqual(new Set(PROVIDER_KEYED_FIELDS));
  });

    // 型号退役不改名（2026-10-01 定案）：旧 id 原样通过，报错可见可自救。
  // provider 被删 / 被并进别家时,存档里的 defaultProvider 会指向一个
  // getAdapter 解析不出的 id。那不是「下拉里少一项」,而是【设置面板整块塌掉】:
  // currentAdapter 为 undefined,地址框、模型下拉、文档链接全都不渲染,用户看到
  // 的是那一栏凭空消失,而且 resolveProvider 返回 null,一句话都发不出去。
  describe('存档迁移', () => {
    // 迁移已经合并成一趟，version 不再参与任何判断；这里传 0 只是为了对上签名。
    const migrate = (persisted: Record<string, unknown>) =>
      (useSettingsStore.persist.getOptions().migrate as (s: unknown, v: number) => Record<string, unknown>)(persisted, 0);

    it('并进 Custom 的那家：落到 llm，key 与地址都不丢', () => {
      const out = migrate({
        defaultProvider: 'litellm',
        apiKeys: { litellm: 'sk-master' },
        modelByProvider: { litellm: 'claude-sonnet-5' },
        baseUrlByProvider: { litellm: 'https://gw.example/v1' },
      });
      expect(out.defaultProvider, '落在解析不出的 id 上会让设置面板整块塌掉').toBe('llm');
      expect((out.apiKeys as Record<string, string>).llm).toBe('sk-master');
      expect((out.apiKeys as Record<string, string>).litellm).toBeUndefined();
      expect((out.modelByProvider as Record<string, string>).llm).toBe('claude-sonnet-5'); // 型号原样通过，改名只动 provider 键
      // ⚠ Custom 读的是 customBaseUrl，不是 baseUrlByProvider —— 只做通用改键的话
      // 用户会落在一个 key 还在、地址却空了的 Custom 上，照样发不出请求。
      expect(out.customBaseUrl, '地址没搬到 Custom 实际读的字段').toBe('https://gw.example/v1');
    });

    it('没存过覆盖地址时用它当初的默认地址，不留空', () => {
      const out = migrate({ defaultProvider: 'litellm', apiKeys: { litellm: 'sk-x' } });
      expect(out.defaultProvider).toBe('llm');
      expect(out.customBaseUrl).toBe('http://127.0.0.1:4000/v1');
    });

    it('用户已经填过 Custom 地址就不覆盖它', () => {
      const out = migrate({ defaultProvider: 'litellm', customBaseUrl: 'https://mine/v1', baseUrlByProvider: { litellm: 'https://gw/v1' } });
      expect(out.customBaseUrl).toBe('https://mine/v1');
    });

    // 反方向：迁移表【没写】的删除也不能留下空面板。这条是通用兜底，将来再删
    // provider 而忘了写迁移，最坏也只是回到默认服务商。
    it('迁移表里没有的死 id 也不会留在空里', () => {
      const out = migrate({ defaultProvider: 'some-retired-provider' });
      expect(out.defaultProvider).toBe('deepseek');
      expect(out.defaultModel).toBeTruthy();
    });

    it('活着的 provider 不受影响', () => {
      const out = migrate({ defaultProvider: 'openai', defaultModel: 'gpt-5.6' });
      expect(out.defaultProvider).toBe('openai');
    });

    // 回归：兜底那步一旦排在改名之前，改过名的 provider 在改名前同样「解析不出」，
    // 会被一把推回默认服务商 —— key 还在，人却不在那儿了，而且只认 litellm 的地址
    // 抢救也跟着跳过。迁移合并成一趟之前，这是真实行为。
    it('改过名的 provider 走迁移，不是被推回默认服务商', () => {
      const out = migrate({ defaultProvider: 'litellm', baseUrlByProvider: { litellm: 'https://gw/v1' } });
      expect(out.defaultProvider, '兜底排在改名前会把人推回 deepseek').toBe('llm');
      expect(out.customBaseUrl, '被推回默认服务商之后，只认 litellm 的那段地址抢救就跳过了').toBe('https://gw/v1');
    });

    // 型号原样通过：退役不改名，用户重选（与目录「老型号不留」同方针）。
    it('retired model ids pass through untouched', () => {
      const out = migrate({ defaultModel: 'claude-opus-4-8', modelByProvider: { zhipu: 'glm-4.6' } });
      expect(out.defaultModel).toBe('claude-opus-4-8');
      expect((out.modelByProvider as Record<string, string>).zhipu).toBe('glm-4.6');
    });

    // persist 是【整个对象替换】，初始 state 里那份 PROXY_BY_DEFAULT 只有全新安装
    // 拿得到 —— 不在迁移里回填，老用户就会直连一个本来就不通的域名。
    it('新增的 directBlocked 家，老存档也拿得到默认代理开关', () => {
      const out = migrate({ corsEnabled: { volcengine: false } });
      const cors = out.corsEnabled as Record<string, boolean>;
      for (const k of Object.keys(PROXY_BY_DEFAULT)) {
        if (k === 'volcengine') continue;
        expect(cors[k], `${k} 直连不通，没拿到默认开关就是一条光秃秃的网络错误`).toBe(true);
      }
      expect(cors.volcengine, '用户显式关过的不能被默认值盖回去').toBe(false);
    });

    it('迁移表两条不变量：target 活着、key 已死', () => {
      for (const [from, to] of Object.entries(PROVIDER_ID_MIGRATIONS)) {
        expect(getAdapter(to), `${from} → ${to}：target 必须是活着的 provider`).toBeDefined();
        expect(getAdapter(from), `${from} 仍然是活着的 provider，不该出现在迁移表里`).toBeUndefined();
      }
    });
  });
});

describe('切服务商 / 新装 的默认型号来自目录', () => {
  // 曾经 restore 与初始值都拿 models[0](或更糟:硬编码字面量),与目录的
  // defaultModel 语义错位 —— claude 新面孔落 opus 顶档、tokenhub 落 preview。
  it('switching to a never-used provider lands on its catalog default', () => {
    const store = useSettingsStore.getState();
    const claude = PROVIDER_CATALOG.find(p => p.key === 'claude')!;
    expect(claude.defaultModel).toBeDefined();
    store.setDefaultProvider('claude');
    expect(useSettingsStore.getState().defaultModel).toBe(claude.defaultModel);
  });
});
