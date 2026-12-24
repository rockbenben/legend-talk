// ⚠ 自动生成，请勿手改 —— 手改会在下次同步时被整份覆盖。
// 更新模型清单 / 端点 / 链接：跑 provider 目录同步脚本重新生成本文件。
//
// 这里只有【厂商事实】：模型 id、区域端点、文档与控制台链接、逐 SKU 思考能力，
// 以及思考参数该往请求体里合并什么（thinkingWire / thinkingWireIf）。
// 档位表（thinkingLevels / effortLevels）是【给消费方收窄下拉】用的：只列该型号
// 真有的档，存的值要钳到表里再显示（见各仓自己的 thinking helper）—— 别摆一个
// 厂商不收的档，那一档线上会被钳到别处，界面与实际跑的档就不是一档了。
// 形态按各 provider 的 protocol 给：claude / gemini 是【原生协议】的形状，走
// OpenAI 兼容层时不适用。怎么发（流式/超时/重试/max_tokens）仍是各 app 自己的事。
// 不含机器翻译类 provider。
//
// 例外一行：gemini-openai 不在 registry 里 —— 它是 Google 官方的 OpenAI 兼容面
// （/v1beta/openai/chat/completions），由同步脚本从原生 gemini 行合成，给只讲
// Chat Completions 的消费方用。见同步脚本里那条的注释。

export interface CatalogEndpoint {
  /** 区域/产品线标签，如 "Mainland (CN)" / "International" */
  label: string;
  /** 完整请求地址 */
  url: string;
  /** 去掉动作路径后的 base，如 https://api.deepseek.com */
  baseUrl: string;
  /**
   * 该端点自己的官方文档。地域或计费节点和自建网关可覆盖服务级入口。
   */
  docs?: string;
  /** Optional region-specific credential console. */
  apiKeyUrl?: string;
}

export interface CatalogThinkingScope {
  thinkingBaseUrls?: readonly string[];
  thinkingWorkspaceRegions?: readonly string[];
  fixedTemperature?: boolean;
}

export interface CatalogModel extends CatalogThinkingScope {
  id: string;
  name: string;
  /** 该 SKU 支持思考模式 */
  thinking?: boolean;
  /** 该 SKU 接受的思考档位，由低到高。声明它 = 厂商没有关闭开关，最低档就是"最关" */
  thinkingLevels?: readonly string[];
  /**
   * 该 SKU 收哪些 effort（不含 none —— 那是关闭值，由 thinkingWire 的 off 槽表达）。
   * 与 thinkingLevels 分开：一个是"关不掉"，一个是"关得掉但档位受限"
   * （OpenRouter 的 deepseek-v4.1-flash / hy3 / nemotron-3-super / kimi-k3，
   * 官方 supported_efforts 里有的没有 medium）。
   * 声明了就只列它真有的档位 —— 用户不会拨到一个官方没有的档。
   * 缺省 = 该 SKU 收全部档位。
   */
  effortLevels?: readonly string[];
  /**
   * 各档位该往请求体里合并的字段。缺省 = 这个 SKU 不发任何思考参数
   * （已知不思考，或该 provider 没有已知的线格式 —— 两种都不该乱发）。
   * 缺 off 键 = 关闭态不发。若厂商不能关闭，预设的 off 槽是历史设置所用的最低档，而不是关闭。
   *
   * ⚠ 形态是按该 provider 的 protocol 字段给的。claude / gemini 这里给的是【原生
   * 协议】的形状（/v1/messages、:streamGenerateContent）—— 你要是改走 OpenAI
   * 兼容层，这份不适用。
   */
  thinkingWire?: {
    off?: Record<string, unknown>;
    on?: Record<string, unknown>;
    minimal?: Record<string, unknown>;
    low?: Record<string, unknown>;
    medium?: Record<string, unknown>;
    high?: Record<string, unknown>;
    xhigh?: Record<string, unknown>;
    max?: Record<string, unknown>;
  };
}

export interface CatalogProvider {
  key: string;
  label: string;
  category: "llm" | "aggregator";
  /** 决定走哪个 adapter */
  protocol: string;
  docs?: string;
  apiKeyUrl?: string;
  defaultModel?: string;
  /** false = 这家没有关闭值，关闭态只能发最低档（仍在推理、仍在计费） */
  canDisableThinking: boolean;
  /**
   * true = 该 provider 当前【浏览器直连是坏的】（CORS 缺头 / 预检 404 / 按 origin
   * 拦截），必须经代理或中转。是实测得出的当前事实，不是永恒属性 —— 上游修好后
   * 会在下次同步里变回 false，所以别把它硬编码进业务分支，跟着这个字段走。
   */
  directBlocked: boolean;
  /**
   * true = 在各 app 的默认 provider 选择器里【隐藏】，用户要打开一个默认关的高级
   * 开关才放出来（被标的都是订阅套餐端点：官方文档写明，在非 AI 编程工具 /
   * 允许范围之外使用套餐端点可能被判定滥用，
   * 导致订阅停用或账号 / API Key 封禁）。
   *
   * ⚠ 这【只】是默认 UI 过滤，不是禁用：行为层必须照常工作 —— 已经选了它的老
   * 设置、导入的设置文件、显式指定都要能解析能用。开关只是把选项放出来。
   */
  hidden?: boolean;
  /**
   * true = 这家的【地址才是凭据】，apiKey 可选甚至根本不存在（自建网关、局域网
   * 里的本地推理服务）。界面不该拿「没填 key」拦住开跑 —— 那会让本地模型完全用
   * 不了，而用户只能随便编一个字符串糊弄过去。
   */
  keyOptional?: boolean;
  /**
   * 上游硬性要求的会话头名（如 opencodeGo 的 x-opencode-session）。
   * 声明了它 = 每次会话/探测都必须生成稳定非空 id 放进这个请求头，缺省会直接 400。
   */
  sessionHeader?: string;
  /** Exact hand-entered model rules. Unknown IDs have no provider-wide wire fallback. */
  thinkingWireIf?: readonly ({ pattern: string; wire: CatalogModel["thinkingWire"]; effortLevels?: readonly string[] } & CatalogThinkingScope)[];
  /** Explicit non-default endpoints retained for existing settings and relay routing. */
  compatibilityEndpoints?: readonly CatalogEndpoint[];
  /** [0] 为默认端点 */
  endpoints: readonly CatalogEndpoint[];
  models: readonly CatalogModel[];
}

export const PROVIDER_CATALOG: readonly CatalogProvider[] = [
  {
    key: "deepseek",
    label: "DeepSeek",
    category: "llm",
    protocol: "openai",
    docs: "https://api-docs.deepseek.com/",
    apiKeyUrl: "https://platform.deepseek.com/api_keys",
    defaultModel: "deepseek-flash",
    canDisableThinking: true,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.deepseek.com/chat/completions", baseUrl: "https://api.deepseek.com" },
    ],
    models: [
      { id: "deepseek-flash", name: "DeepSeek Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"enabled"},"reasoning_effort":"low"},"high":{"thinking":{"type":"enabled"},"reasoning_effort":"high"},"max":{"thinking":{"type":"enabled"},"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://api.deepseek.com"] },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"enabled"},"reasoning_effort":"low"},"high":{"thinking":{"type":"enabled"},"reasoning_effort":"high"},"max":{"thinking":{"type":"enabled"},"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://api.deepseek.com"] },
    ],
  },
  {
    key: "openai",
    label: "OpenAI",
    category: "llm",
    protocol: "openai",
    docs: "https://developers.openai.com/api/docs/guides/text",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    defaultModel: "gpt-6-luna",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.openai.com/v1/chat/completions", baseUrl: "https://api.openai.com/v1" },
    ],
    models: [
      { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.openai.com/v1"] },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.openai.com/v1"] },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://api.openai.com/v1"] },
      { id: "gpt-6-luna", name: "GPT-6 Luna", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://api.openai.com/v1"] },
    ],
  },
  {
    key: "claude",
    label: "Claude",
    category: "llm",
    protocol: "anthropic",
    docs: "https://platform.claude.com/docs/en/home",
    apiKeyUrl: "https://platform.claude.com/keys/api-keys",
    defaultModel: "claude-sonnet-5-6",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^claude-opus-5-5$","wire":{"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]},{"pattern":"^claude-sonnet-5-5$","wire":{"off":{"thinking":{"type":"between_tools"},"output_config":{"effort":"low"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]},{"pattern":"^claude-opus-4-7$","wire":{"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]},{"pattern":"^claude-opus-4-8$","wire":{"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]},{"pattern":"^claude-opus-5$","wire":{"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]},{"pattern":"^claude-sonnet-5$","wire":{"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.anthropic.com/v1"]}],
    endpoints: [
      { label: "Anthropic", url: "https://api.anthropic.com/v1/messages", baseUrl: "https://api.anthropic.com/v1" },
    ],
    models: [
      { id: "claude-opus-5-6", name: "Claude Opus 5.6", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}},"off":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}}}, thinkingBaseUrls: ["https://api.anthropic.com/v1"] },
      { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}},"off":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}}}, thinkingBaseUrls: ["https://api.anthropic.com/v1"] },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}}}, thinkingBaseUrls: ["https://api.anthropic.com/v1"] },
      { id: "claude-fable-5-2", name: "Claude Fable 5.2", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}},"medium":{"thinking":{"type":"adaptive"},"output_config":{"effort":"medium"}},"high":{"thinking":{"type":"adaptive"},"output_config":{"effort":"high"}},"xhigh":{"thinking":{"type":"adaptive"},"output_config":{"effort":"xhigh"}},"max":{"thinking":{"type":"adaptive"},"output_config":{"effort":"max"}},"off":{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}}}, thinkingBaseUrls: ["https://api.anthropic.com/v1"] },
    ],
  },
  {
    key: "gemini",
    label: "Gemini",
    category: "llm",
    protocol: "gemini",
    docs: "https://aistudio.google.com/api-reference/generate-content",
    apiKeyUrl: "https://aistudio.google.com/app/api-keys",
    defaultModel: "gemini-helium",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^gemini-3\\.8-flash$","wire":{"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}}},"effortLevels":["low","medium","high"],"thinkingBaseUrls":["https://generativelanguage.googleapis.com"]},{"pattern":"^gemini-3\\.6-flash$","wire":{"minimal":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}},"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}}},"effortLevels":["minimal","low","medium","high"],"thinkingBaseUrls":["https://generativelanguage.googleapis.com"]}],
    endpoints: [
      { label: "Google AI", url: "https://generativelanguage.googleapis.com/v1beta/models", baseUrl: "https://generativelanguage.googleapis.com" },
    ],
    models: [
      { id: "gemini-4-carbon", name: "Gemini 4 Carbon", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}},"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
      { id: "gemini-4-neon", name: "Gemini 4 Neon", thinking: true, thinkingLevels: ["low","medium","high","xhigh"], thinkingWire: {"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}},"xhigh":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"XHIGH"}}},"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
      { id: "gemini-helium", name: "Gemini Helium", thinking: true, thinkingLevels: ["minimal","low","medium","high","xhigh"], thinkingWire: {"minimal":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}},"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}},"xhigh":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"XHIGH"}}},"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
      { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", thinking: true, thinkingLevels: ["minimal","low","medium","high"], thinkingWire: {"minimal":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}},"low":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"LOW"}}},"medium":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}},"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
      { id: "gemma-4-31b-it", name: "Gemma 4 31B", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
      { id: "gemma-4-26b-a4b-it", name: "Gemma 4 26B A4B", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"MINIMAL"}}},"high":{"generationConfig":{"thinkingConfig":{"thinkingLevel":"HIGH"}}}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com"] },
    ],
  },
  {
    key: "gemini-openai",
    label: "Google AI Studio",
    category: "llm",
    protocol: "openai",
    docs: "https://aistudio.google.com/docs/openai",
    apiKeyUrl: "https://aistudio.google.com/app/api-keys",
    defaultModel: "gemini-helium",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "OpenAI compatibility", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
    ],
    models: [
      { id: "gemini-4-carbon", name: "Gemini 4 Carbon", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"off":{"reasoning_effort":"low"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com/v1beta/openai"] },
      { id: "gemini-4-neon", name: "Gemini 4 Neon", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"off":{"reasoning_effort":"low"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com/v1beta/openai"] },
      { id: "gemini-helium", name: "Gemini Helium", thinking: true, thinkingLevels: ["minimal","low","medium","high"], thinkingWire: {"off":{"reasoning_effort":"minimal"},"minimal":{"reasoning_effort":"minimal"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com/v1beta/openai"] },
      { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"off":{"reasoning_effort":"low"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://generativelanguage.googleapis.com/v1beta/openai"] },
    ],
  },
  {
    key: "qwenPlatform",
    label: "Qwen AI Platform",
    category: "llm",
    protocol: "openai",
    docs: "https://platform.qianwenai.com/docs/api-reference/chat/openai-chat",
    apiKeyUrl: "https://platform.qianwenai.com/home/api-keys",
    defaultModel: "qwen3.8-flash",
    canDisableThinking: true,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^qwen4-35b-a3b$","wire":{"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}},"effortLevels":["low","high","xhigh"],"thinkingBaseUrls":["https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1"]}],
    endpoints: [
      { label: "Beijing (CN)", url: "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1" },
      { label: "Singapore", url: "https://ap-southeast-1.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://ap-southeast-1.maas.qianwenaiapi.com/compatible-mode/v1" },
      { label: "Hong Kong", url: "https://cn-hongkong.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://cn-hongkong.maas.qianwenaiapi.com/compatible-mode/v1" },
      { label: "US (Virginia)", url: "https://us-east-1.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://us-east-1.maas.qianwenaiapi.com/compatible-mode/v1" },
      { label: "Germany (Frankfurt)", url: "https://eu-central-1.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://eu-central-1.maas.qianwenaiapi.com/compatible-mode/v1" },
      { label: "Japan (Tokyo)", url: "https://ap-northeast-1.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", baseUrl: "https://ap-northeast-1.maas.qianwenaiapi.com/compatible-mode/v1" },
    ],
    models: [
      { id: "qwen4-max", name: "Qwen4 Max", thinking: true, effortLevels: ["low","high","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-southeast-1.maas.qianwenaiapi.com/compatible-mode/v1","https://cn-hongkong.maas.qianwenaiapi.com/compatible-mode/v1","https://us-east-1.maas.qianwenaiapi.com/compatible-mode/v1","https://eu-central-1.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-northeast-1.maas.qianwenaiapi.com/compatible-mode/v1"] },
      { id: "qwen3.8-max", name: "Qwen3.8 Max", thinking: true, effortLevels: ["low","medium","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-southeast-1.maas.qianwenaiapi.com/compatible-mode/v1","https://cn-hongkong.maas.qianwenaiapi.com/compatible-mode/v1","https://us-east-1.maas.qianwenaiapi.com/compatible-mode/v1","https://eu-central-1.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-northeast-1.maas.qianwenaiapi.com/compatible-mode/v1"] },
      { id: "qwen3.8-flash", name: "Qwen3.8 Flash", thinking: true, effortLevels: ["low","medium","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-southeast-1.maas.qianwenaiapi.com/compatible-mode/v1","https://cn-hongkong.maas.qianwenaiapi.com/compatible-mode/v1","https://us-east-1.maas.qianwenaiapi.com/compatible-mode/v1","https://eu-central-1.maas.qianwenaiapi.com/compatible-mode/v1","https://ap-northeast-1.maas.qianwenaiapi.com/compatible-mode/v1"] },
    ],
  },
  {
    key: "moonshot",
    label: "Kimi (Moonshot)",
    category: "llm",
    protocol: "openai",
    docs: "https://platform.kimi.com/docs/models",
    apiKeyUrl: "https://platform.kimi.com/console/api-keys",
    defaultModel: "kimi-k3.1-pro",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Mainland (CN)", url: "https://api.moonshot.cn/v1/chat/completions", baseUrl: "https://api.moonshot.cn/v1" },
      { label: "International", url: "https://api.moonshot.ai/v1/chat/completions", baseUrl: "https://api.moonshot.ai/v1", docs: "https://platform.kimi.ai/docs/models", apiKeyUrl: "https://platform.kimi.ai/console/api-keys" },
    ],
    models: [
      { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.moonshot.cn/v1","https://api.moonshot.ai/v1"] },
      { id: "kimi-k3.1-pro-highspeed", name: "Kimi K3.1 Pro HighSpeed", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.moonshot.cn/v1","https://api.moonshot.ai/v1"] },
      { id: "kimi-k3", name: "Kimi K3", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.moonshot.cn/v1","https://api.moonshot.ai/v1"] },
    ],
  },
  {
    key: "doubao",
    label: "Doubao (Volcengine)",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.volcengine.com/docs/ark/model-list",
    apiKeyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    defaultModel: "doubao-seed-2-1-turbo-260628",
    canDisableThinking: true,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://ark.cn-beijing.volces.com/api/v3/chat/completions", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
    ],
    models: [
      { id: "doubao-seed-evolving", name: "Doubao Seed Evolving", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://ark.cn-beijing.volces.com/api/v3"] },
      { id: "doubao-seed-2-1-pro-260915", name: "Doubao Seed 2.1 Pro", thinking: true, effortLevels: ["low","medium","high"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://ark.cn-beijing.volces.com/api/v3"] },
      { id: "doubao-seed-2-1-lite-260915", name: "Doubao Seed 2.1 Lite", thinking: true, effortLevels: ["low","medium","high"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://ark.cn-beijing.volces.com/api/v3"] },
      { id: "doubao-seed-2-1-turbo-260628", name: "Doubao Seed 2.1 Turbo", thinking: true, effortLevels: ["low","medium","high"], thinkingWire: {"off":{"thinking":{"type":"disabled"}},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://ark.cn-beijing.volces.com/api/v3"] },
    ],
  },
  {
    key: "mimo",
    label: "Xiaomi MiMo",
    category: "llm",
    protocol: "openai",
    docs: "https://mimo.mi.com/docs/api/chat/openai-api",
    apiKeyUrl: "https://mimo.mi.com/platform/console/api-keys",
    defaultModel: "mimo-v2.6-flash",
    canDisableThinking: true,
    directBlocked: false,
    endpoints: [
      { label: "Pay-as-you-go", url: "https://api.xiaomimimo.com/v1/chat/completions", baseUrl: "https://api.xiaomimimo.com/v1" },
      { label: "Token Plan (CN)", url: "https://token-plan-cn.xiaomimimo.com/v1/chat/completions", baseUrl: "https://token-plan-cn.xiaomimimo.com/v1", docs: "https://mimo.mi.com/docs/en-US/tokenplan/Token%20Plan/quick-access", apiKeyUrl: "https://mimo.mi.com/platform/console/plan-manage" },
      { label: "Token Plan (Singapore)", url: "https://token-plan-sgp.xiaomimimo.com/v1/chat/completions", baseUrl: "https://token-plan-sgp.xiaomimimo.com/v1", docs: "https://mimo.mi.com/docs/en-US/tokenplan/Token%20Plan/quick-access", apiKeyUrl: "https://mimo.mi.com/platform/console/plan-manage" },
      { label: "Token Plan (Europe)", url: "https://token-plan-ams.xiaomimimo.com/v1/chat/completions", baseUrl: "https://token-plan-ams.xiaomimimo.com/v1", docs: "https://mimo.mi.com/docs/en-US/tokenplan/Token%20Plan/quick-access", apiKeyUrl: "https://mimo.mi.com/platform/console/plan-manage" },
    ],
    models: [
      { id: "mimo-v2.6-flash", name: "MiMo V2.6 Flash", thinking: true, thinkingWire: {"off":{"thinking":{"type":"disabled"}},"on":{"thinking":{"type":"enabled"}}}, thinkingBaseUrls: ["https://api.xiaomimimo.com/v1"] },
      { id: "mimo-v2.6-pro", name: "MiMo V2.6 Pro", thinking: true, thinkingWire: {"off":{"thinking":{"type":"disabled"}},"on":{"thinking":{"type":"enabled"}}}, thinkingBaseUrls: ["https://api.xiaomimimo.com/v1"] },
    ],
  },
  {
    key: "zhipu",
    label: "Zhipu GLM",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.bigmodel.cn/cn/guide/start/model-overview",
    apiKeyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    defaultModel: "glm-5.3-flash",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Mainland (CN)", url: "https://open.bigmodel.cn/api/paas/v4/chat/completions", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
      { label: "International (Z.ai)", url: "https://api.z.ai/api/paas/v4/chat/completions", baseUrl: "https://api.z.ai/api/paas/v4", docs: "https://docs.z.ai/api-reference/llm/chat-completion", apiKeyUrl: "https://z.ai/manage-apikey/apikey-list" },
    ],
    models: [
      { id: "glm-5.4", name: "GLM-5.4", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"thinking":{"type":"enabled"},"reasoning_effort":"low"},"high":{"thinking":{"type":"enabled"},"reasoning_effort":"high"},"max":{"thinking":{"type":"enabled"},"reasoning_effort":"max"},"off":{"thinking":{"type":"enabled"},"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://open.bigmodel.cn/api/paas/v4","https://api.z.ai/api/paas/v4"] },
      { id: "glm-5.3-flash", name: "GLM-5.3 Flash", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"thinking":{"type":"enabled"},"reasoning_effort":"low"},"high":{"thinking":{"type":"enabled"},"reasoning_effort":"high"},"max":{"thinking":{"type":"enabled"},"reasoning_effort":"max"},"off":{"thinking":{"type":"enabled"},"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://open.bigmodel.cn/api/paas/v4","https://api.z.ai/api/paas/v4"] },
      { id: "glm-5.3-flashx", name: "GLM-5.3 FlashX", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"thinking":{"type":"enabled"},"reasoning_effort":"low"},"high":{"thinking":{"type":"enabled"},"reasoning_effort":"high"},"max":{"thinking":{"type":"enabled"},"reasoning_effort":"max"},"off":{"thinking":{"type":"enabled"},"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://open.bigmodel.cn/api/paas/v4","https://api.z.ai/api/paas/v4"] },
    ],
  },
  {
    key: "minimax",
    label: "MiniMax",
    category: "llm",
    protocol: "openai",
    docs: "https://platform.minimax.cn/docs/api-reference/text-chat-openai",
    apiKeyUrl: "https://platform.minimax.cn/console/keys",
    defaultModel: "MiniMax-M3.1-Flash",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^MiniMax-M4-Highspeed$","wire":{"low":{"thinking":{"type":"adaptive"},"reasoning_effort":"low"},"medium":{"thinking":{"type":"adaptive"},"reasoning_effort":"medium"},"high":{"thinking":{"type":"adaptive"},"reasoning_effort":"high"},"xhigh":{"thinking":{"type":"adaptive"},"reasoning_effort":"xhigh"},"max":{"thinking":{"type":"adaptive"},"reasoning_effort":"max"}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://api.minimax.cn/v1","https://api.minimax.io/v1","https://api-us.minimax.io/v1"],"fixedTemperature":true}],
    compatibilityEndpoints: [{"label":"Legacy","url":"https://api.minimaxi.com/v1/chat/completions","baseUrl":"https://api.minimaxi.com/v1"}],
    endpoints: [
      { label: "Mainland (CN)", url: "https://api.minimax.cn/v1/chat/completions", baseUrl: "https://api.minimax.cn/v1" },
      { label: "International", url: "https://api.minimax.io/v1/chat/completions", baseUrl: "https://api.minimax.io/v1", docs: "https://platform.minimax.io/docs/api-reference/text-chat-openai", apiKeyUrl: "https://platform.minimax.io/console/keys" },
    ],
    models: [
      { id: "MiniMax-M3.1-Flash", name: "MiniMax M3.1 Flash", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"thinking":{"type":"adaptive"},"reasoning_effort":"low"},"medium":{"thinking":{"type":"adaptive"},"reasoning_effort":"medium"},"high":{"thinking":{"type":"adaptive"},"reasoning_effort":"high"},"xhigh":{"thinking":{"type":"adaptive"},"reasoning_effort":"xhigh"},"max":{"thinking":{"type":"adaptive"},"reasoning_effort":"max"},"off":{"thinking":{"type":"adaptive"},"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.minimax.cn/v1","https://api.minimax.io/v1"], fixedTemperature: true },
      { id: "MiniMax-M4", name: "MiniMax M4", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"thinking":{"type":"adaptive"},"reasoning_effort":"low"},"medium":{"thinking":{"type":"adaptive"},"reasoning_effort":"medium"},"high":{"thinking":{"type":"adaptive"},"reasoning_effort":"high"},"xhigh":{"thinking":{"type":"adaptive"},"reasoning_effort":"xhigh"},"max":{"thinking":{"type":"adaptive"},"reasoning_effort":"max"},"off":{"thinking":{"type":"adaptive"},"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.minimax.cn/v1","https://api.minimax.io/v1","https://api-us.minimax.io/v1"], fixedTemperature: true },
    ],
  },
  {
    key: "stepfun",
    label: "StepFun (阶跃星辰)",
    category: "llm",
    protocol: "openai",
    docs: "https://platform.stepfun.com/docs/zh/guides/models/list",
    apiKeyUrl: "https://platform.stepfun.com/interface-key",
    defaultModel: "step-3.5-flash",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.stepfun.com/v1/chat/completions", baseUrl: "https://api.stepfun.com/v1" },
    ],
    models: [
      { id: "step-3.5-flash", name: "Step 3.5 Flash", thinking: true, thinkingLevels: ["low","high"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.stepfun.com/v1"] },
      { id: "step-3.7-flash", name: "Step 3.7 Flash", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.stepfun.com/v1"] },
      { id: "step-5", name: "Step 5", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.stepfun.com/v1"] },
    ],
  },
  {
    key: "qianfan",
    label: "Baidu ERNIE (Qianfan)",
    category: "llm",
    protocol: "openai",
    docs: "https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j",
    apiKeyUrl: "https://console.bce.baidu.com/iam/#/iam/apikey/list",
    defaultModel: "ernie-5.1",
    canDisableThinking: true,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://qianfan.baidubce.com/v2/chat/completions", baseUrl: "https://qianfan.baidubce.com/v2" },
    ],
    models: [
      { id: "ernie-5.1", name: "ERNIE 5.1", thinking: true, thinkingWire: {"off":{"enable_thinking":false},"on":{"enable_thinking":true}}, thinkingBaseUrls: ["https://qianfan.baidubce.com/v2"] },
    ],
  },
  {
    key: "mistral",
    label: "Mistral",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.mistral.ai/api",
    apiKeyUrl: "https://console.mistral.ai/api-keys",
    defaultModel: "mistral-small-latest",
    canDisableThinking: true,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^mistral-large-4-0$","wire":{"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}},"effortLevels":["low","medium","high"],"thinkingBaseUrls":["https://api.mistral.ai/v1"]},{"pattern":"^zai-glm-5-3$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://api.mistral.ai/v1"]},{"pattern":"^zai-glm-5-3-flash$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://api.mistral.ai/v1"]}],
    endpoints: [
      { label: "Default", url: "https://api.mistral.ai/v1/chat/completions", baseUrl: "https://api.mistral.ai/v1" },
    ],
    models: [
      { id: "mistral-small-latest", name: "Mistral Small 4", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://api.mistral.ai/v1"] },
      { id: "ministral-14b-2512", name: "Ministral 3 14B", thinkingBaseUrls: ["https://api.mistral.ai/v1"] },
    ],
  },
  {
    key: "grok",
    label: "xAI (Grok)",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.grok.com/developers/rest-api-reference/inference",
    apiKeyUrl: "https://console.x.ai/",
    defaultModel: "grok-4.7",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^grok-4\\.6$","wire":{"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}},"effortLevels":["low","medium","high","xhigh"],"thinkingBaseUrls":["https://api.grok.com/v1","https://api.x.ai/v1","https://us.api.grok.com/v1"]},{"pattern":"^grok-4\\.5$","wire":{"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}},"effortLevels":["low","medium","high"],"thinkingBaseUrls":["https://api.grok.com/v1","https://api.x.ai/v1","https://us.api.grok.com/v1"]}],
    endpoints: [
      { label: "Global", url: "https://api.grok.com/v1/chat/completions", baseUrl: "https://api.grok.com/v1" },
      { label: "United States", url: "https://us.api.grok.com/v1/chat/completions", baseUrl: "https://us.api.grok.com/v1" },
      { label: "Global (Legacy)", url: "https://api.x.ai/v1/chat/completions", baseUrl: "https://api.x.ai/v1" },
    ],
    models: [
      { id: "grok-4.7", name: "Grok 4.7", thinking: true, thinkingLevels: ["low","medium","high","xhigh"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.grok.com/v1","https://api.x.ai/v1","https://us.api.grok.com/v1"] },
    ],
  },
  {
    key: "cohere",
    label: "Cohere",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.cohere.com/docs/compatibility-api",
    apiKeyUrl: "https://dashboard.cohere.com/api-keys",
    defaultModel: "command-a-plus-05-2026",
    canDisableThinking: true,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.cohere.ai/compatibility/v1/chat/completions", baseUrl: "https://api.cohere.ai/compatibility/v1" },
    ],
    models: [
      { id: "command-a-plus-05-2026", name: "Command A Plus", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://api.cohere.ai/compatibility/v1"] },
      { id: "command-a-reasoning-08-2025", name: "Command A Reasoning", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://api.cohere.ai/compatibility/v1"] },
    ],
  },
  {
    key: "yandex",
    label: "YandexGPT (AI Studio)",
    category: "llm",
    protocol: "yandex",
    docs: "https://aistudio.yandex.ru/en/docs/ai-studio/operations/generation/completions-basic",
    apiKeyUrl: "https://aistudio.yandex.ru/platform/folders/",
    defaultModel: "yandexgpt-5.1",
    canDisableThinking: true,
    directBlocked: true,
    endpoints: [
      { label: "Yandex AI Studio", url: "https://ai.api.cloud.yandex.net/v1/chat/completions", baseUrl: "https://ai.api.cloud.yandex.net/v1" },
      { label: "Yandex Cloud (Legacy)", url: "https://llm.api.cloud.yandex.net/v1/chat/completions", baseUrl: "https://llm.api.cloud.yandex.net/v1" },
    ],
    models: [
      { id: "yandexgpt-5.1", name: "YandexGPT Pro 5.1" },
      { id: "yandexgpt-5-pro", name: "YandexGPT Pro 5" },
      { id: "aliceai-llm", name: "Alice AI LLM" },
      { id: "aliceai-llm-flash", name: "Alice AI LLM Flash" },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { id: "qwen4-35b-a3b", name: "Qwen4 35B A3B" },
      { id: "qwen3.6-35b-a3b", name: "Qwen3.6 35B" },
      { id: "glm-5.4", name: "GLM-5.4" },
    ],
  },
  {
    key: "openrouter",
    label: "OpenRouter",
    category: "aggregator",
    protocol: "openai",
    docs: "https://openrouter.ai/docs/guides/best-practices/reasoning-tokens",
    apiKeyUrl: "https://openrouter.ai/settings/keys",
    defaultModel: "google/gemma-4-26b-a4b-it:free",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^anthropic/claude-sonnet-5$","wire":{"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://openrouter.ai/api/v1"]},{"pattern":"^anthropic/claude-sonnet-5\\.5$","wire":{"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://openrouter.ai/api/v1"]},{"pattern":"^anthropic/claude-opus-5\\.5$","wire":{"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}}},"effortLevels":["low","medium","high","xhigh","max"],"thinkingBaseUrls":["https://openrouter.ai/api/v1"]}],
    endpoints: [
      { label: "Default", url: "https://openrouter.ai/api/v1/chat/completions", baseUrl: "https://openrouter.ai/api/v1" },
    ],
    models: [
      { id: "deepseek/deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "anthropic/claude-sonnet-5.6", name: "Claude Sonnet 5.6", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "anthropic/claude-opus-5.6", name: "Claude Opus 5.6", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "google/gemini-4-carbon", name: "Gemini 4 Carbon", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "google/gemini-helium", name: "Gemini Helium", thinking: true, thinkingLevels: ["minimal","low","medium","high","xhigh"], thinkingWire: {"minimal":{"reasoning":{"effort":"minimal"}},"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"off":{"reasoning":{"effort":"minimal"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "qwen/qwen4-max", name: "Qwen4 Max", thinking: true, effortLevels: ["low","high","xhigh"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "openai/gpt-6-luna", name: "GPT-6 Luna", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "z-ai/glm-5.3", name: "GLM-5.3", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "x-ai/grok-4.7", name: "Grok 4.7", thinking: true, thinkingLevels: ["low","medium","high","xhigh"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "moonshotai/kimi-k3", name: "Kimi K3", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning":{"enabled":false}},"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "nvidia/nemotron-3.5-lightning:free", name: "Nemotron 3.5 Lightning (free)", thinking: true, thinkingWire: {"off":{"reasoning":{"enabled":false}},"on":{"reasoning":{"enabled":true}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "google/gemma-4-26b-a4b-it:free", name: "Gemma 4 26B A4B (free)", thinking: true, thinkingWire: {"off":{"reasoning":{"enabled":false}},"on":{"reasoning":{"enabled":true}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "minimax/minimax-m4", name: "MiniMax M4", thinking: true, thinkingLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"medium":{"reasoning":{"effort":"medium"}},"high":{"reasoning":{"effort":"high"}},"xhigh":{"reasoning":{"effort":"xhigh"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
      { id: "z-ai/glm-5.4", name: "GLM-5.4", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning":{"effort":"low"}},"high":{"reasoning":{"effort":"high"}},"max":{"reasoning":{"effort":"max"}},"off":{"reasoning":{"effort":"low"}}}, thinkingBaseUrls: ["https://openrouter.ai/api/v1"] },
    ],
  },
  {
    key: "bailian",
    label: "Alibaba Bailian",
    category: "aggregator",
    protocol: "openai",
    docs: "https://help.aliyun.com/model-studio/qwen-api-via-openai-chat-completions",
    apiKeyUrl: "https://bailian.console.aliyun.com/?tab=model#/api-key",
    defaultModel: "qwen3.8-flash",
    canDisableThinking: true,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^qwen4-35b-a3b$","wire":{"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}},"effortLevels":["low","high","xhigh"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"]},{"pattern":"^qwen3\\.8-2\\.4t-a95b$","wire":{"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}},"effortLevels":["low","medium","xhigh"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1"]},{"pattern":"^qwen3\\.8-27b$","wire":{"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}},"effortLevels":["low","medium","xhigh"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1"]},{"pattern":"^kimi-k3\\.1-pro$","wire":{"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","medium","high","max"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"],"fixedTemperature":true},{"pattern":"^deepseek-v4\\.1-flash$","wire":{"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"]},{"pattern":"^glm-5\\.4$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"],"thinkingWorkspaceRegions":["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"]}],
    endpoints: [
      { label: "Mainland (CN)", url: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
      { label: "International", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1" },
      { label: "US", url: "https://dashscope-us.aliyuncs.com/compatible-mode/v1/chat/completions", baseUrl: "https://dashscope-us.aliyuncs.com/compatible-mode/v1" },
      { label: "Hong Kong", url: "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", baseUrl: "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1" },
    ],
    models: [
      { id: "qwen4-max", name: "Qwen4 Max", thinking: true, effortLevels: ["low","high","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"], thinkingWorkspaceRegions: ["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"] },
      { id: "qwen3.8-max", name: "Qwen3.8 Max", thinking: true, effortLevels: ["low","medium","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"], thinkingWorkspaceRegions: ["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"] },
      { id: "qwen3.8-flash", name: "Qwen3.8 Flash", thinking: true, effortLevels: ["low","medium","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://dashscope.aliyuncs.com/compatible-mode/v1","https://dashscope-intl.aliyuncs.com/compatible-mode/v1","https://dashscope-us.aliyuncs.com/compatible-mode/v1","https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1"], thinkingWorkspaceRegions: ["cn-beijing","ap-southeast-1","us-east-1","cn-hongkong","eu-central-1","ap-northeast-1"] },
    ],
  },
  {
    key: "tokenhub",
    label: "TokenHub (Tencent)",
    category: "aggregator",
    protocol: "openai",
    docs: "https://cloud.tencent.com/document/product/1823/130079",
    apiKeyUrl: "https://console.cloud.tencent.com/tokenhub/apikey",
    defaultModel: "hy4-flash",
    canDisableThinking: false,
    directBlocked: true,
    thinkingWireIf: [{"pattern":"^kimi-k3\\.1-pro-highspeed$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"],"fixedTemperature":true},{"pattern":"^kimi-k2\\.8-preview$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"],"fixedTemperature":true},{"pattern":"^glm-5\\.3$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]},{"pattern":"^glm-5\\.3-flash$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]},{"pattern":"^glm-5\\.3-flashx$","wire":{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]},{"pattern":"^mimo-v2\\.6-flash$","wire":{"off":{"thinking":{"type":"disabled"}},"on":{"thinking":{"type":"enabled"}}},"effortLevels":[],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]},{"pattern":"^deepseek-v4\\.1-flash-1017$","wire":{"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["low","high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]},{"pattern":"^glm-5\\.2$","wire":{"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}},"effortLevels":["high","max"],"thinkingBaseUrls":["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"]}],
    endpoints: [
      { label: "Mainland (CN)", url: "https://tokenhub.tencentmaas.com/v1/chat/completions", baseUrl: "https://tokenhub.tencentmaas.com/v1" },
      { label: "International", url: "https://tokenhub-intl.tencentmaas.com/v1/chat/completions", baseUrl: "https://tokenhub-intl.tencentmaas.com/v1" },
    ],
    models: [
      { id: "hy4-flash", name: "Hunyuan hy4 Flash", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"no_think"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "hy4", name: "Hunyuan hy4", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"no_think"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1"] },
      { id: "glm-5.4", name: "GLM-5.4", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "kimi-k3", name: "Kimi K3", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"], fixedTemperature: true },
      { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, thinkingLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"], fixedTemperature: true },
      { id: "minimax-m4", name: "MiniMax M4", thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
      { id: "step-5", name: "Step 5" },
      { id: "mimo-v2.6-pro", name: "MiMo V2.6 Pro", thinking: true, thinkingWire: {"off":{"thinking":{"type":"disabled"}},"on":{"thinking":{"type":"enabled"}}}, thinkingBaseUrls: ["https://tokenhub.tencentmaas.com/v1","https://tokenhub.tencentmaas.cn/v1","https://tokenhub-intl.tencentmaas.com/v1","https://tokenhub-intl.tencentmaas.cn/v1"] },
    ],
  },
  {
    key: "siliconflow",
    label: "SiliconFlow",
    category: "aggregator",
    protocol: "openai",
    docs: "https://docs.siliconflow.cn/docs/api/chat-completions-post",
    apiKeyUrl: "https://cloud.siliconflow.cn/me/account/ak",
    defaultModel: "deepseek-ai/DeepSeek-V4-Flash",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.siliconflow.cn/v1/chat/completions", baseUrl: "https://api.siliconflow.cn/v1" },
    ],
    models: [
      { id: "deepseek-ai/DeepSeek-V4.1-Flash", name: "DeepSeek V4.1 Flash 1214" },
      { id: "deepseek-ai/DeepSeek-V4-Flash", name: "DeepSeek V4 Flash", thinking: true, thinkingLevels: ["high","max"], thinkingWire: {"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://api.siliconflow.cn/v1"] },
      { id: "deepseek-ai/DeepSeek-V4-Pro", name: "DeepSeek V4 Pro" },
      { id: "zai-org/GLM-5.3", name: "GLM-5.3" },
      { id: "Qwen/Qwen3.8-27B", name: "Qwen3.8 27B" },
    ],
  },
  {
    key: "opencodeZen",
    label: "OpenCode Console",
    category: "aggregator",
    protocol: "openai",
    docs: "https://opencode.ai/docs/console/models/",
    apiKeyUrl: "https://opencode.ai/console/account",
    defaultModel: "deepseek-v4.1-flash",
    canDisableThinking: true,
    directBlocked: true,
    compatibilityEndpoints: [{"label":"Legacy","url":"https://opencode.ai/zen/v1/chat/completions","baseUrl":"https://opencode.ai/zen/v1"}],
    endpoints: [
      { label: "Default", url: "https://opencode.ai/inference/openai/v1/chat/completions", baseUrl: "https://opencode.ai/inference/openai/v1" },
    ],
    models: [
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash 1214", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "glm-5.3-flash", name: "GLM 5.3 Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "hy4", name: "Hy4", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "glm-5.3", name: "GLM 5.3", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", thinking: true, effortLevels: ["high","max"], thinkingWire: {"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
      { id: "kimi-k3", name: "Kimi K3", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"], fixedTemperature: true },
      { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"], fixedTemperature: true },
      { id: "qwen3.8-max", name: "Qwen3.8 Max", thinking: true, effortLevels: ["low","medium","xhigh"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://opencode.ai/inference/openai/v1","https://opencode.ai/zen/v1"] },
    ],
  },
  {
    key: "opencodeGo",
    label: "OpenCode Go",
    category: "aggregator",
    protocol: "openai",
    docs: "https://opencode.ai/docs/console/go/",
    apiKeyUrl: "https://opencode.ai/console/account",
    defaultModel: "mimo-v2.6-flash",
    canDisableThinking: true,
    directBlocked: true,
    sessionHeader: "x-opencode-session",
    compatibilityEndpoints: [{"label":"Legacy","url":"https://opencode.ai/zen/go/v1/chat/completions","baseUrl":"https://opencode.ai/zen/go/v1"}],
    endpoints: [
      { label: "Default", url: "https://opencode.ai/inference/go/openai/v1/chat/completions", baseUrl: "https://opencode.ai/inference/go/openai/v1" },
    ],
    models: [
      { id: "kimi-k3.2-flash", name: "Kimi K3.2 Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"], fixedTemperature: true },
      { id: "mimo-v2.6-flash", name: "MiMo V2.6 Flash" },
      { id: "hy4-flash", name: "Hy4 Flash", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "hy4", name: "Hy4", thinking: true, effortLevels: ["high"], thinkingWire: {"off":{"reasoning_effort":"none"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "glm-5.3-flash", name: "GLM 5.3 Flash", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash 1214", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "minimax-m4", name: "MiniMax M4", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"], fixedTemperature: true },
      { id: "mimo-v2.6-pro", name: "MiMo V2.6 Pro" },
      { id: "step-5", name: "Step 5", thinking: true, effortLevels: ["low","medium","high","xhigh","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", thinking: true, effortLevels: ["high","max"], thinkingWire: {"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "glm-5.4", name: "GLM 5.4", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"] },
      { id: "kimi-k3", name: "Kimi K3", thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"], fixedTemperature: true },
      { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, effortLevels: ["low","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"}}, thinkingBaseUrls: ["https://opencode.ai/inference/go/openai/v1","https://opencode.ai/zen/go/v1"], fixedTemperature: true },
    ],
  },
  {
    key: "groq",
    label: "Groq",
    category: "aggregator",
    protocol: "openai",
    docs: "https://console.groq.com/docs/text-chat",
    apiKeyUrl: "https://console.groq.com/keys",
    defaultModel: "openai/gpt-oss-20b",
    canDisableThinking: false,
    directBlocked: false,
    thinkingWireIf: [{"pattern":"^qwen/qwen3\\.8-27b$","wire":{"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}},"effortLevels":["low","medium","high"],"thinkingBaseUrls":["https://api.groq.com/openai/v1"]}],
    endpoints: [
      { label: "Default", url: "https://api.groq.com/openai/v1/chat/completions", baseUrl: "https://api.groq.com/openai/v1" },
    ],
    models: [
      { id: "openai/gpt-oss-20b", name: "GPT-OSS 20B", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.groq.com/openai/v1"] },
      { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.groq.com/openai/v1"] },
    ],
  },
  {
    key: "cerebras",
    label: "Cerebras",
    category: "aggregator",
    protocol: "openai",
    docs: "https://inference-docs.cerebras.ai/models/overview",
    apiKeyUrl: "https://cloud.cerebras.ai/",
    defaultModel: "gpt-oss-120b",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
      { label: "Default", url: "https://api.cerebras.ai/v1/chat/completions", baseUrl: "https://api.cerebras.ai/v1" },
    ],
    models: [
      { id: "gpt-oss-120b", name: "GPT-OSS 120B", thinking: true, thinkingLevels: ["low","medium","high"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://api.cerebras.ai/v1"] },
      { id: "qwen-3.8-27b", name: "Qwen 3.8 27B", thinking: true, effortLevels: ["low","medium","high"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://api.cerebras.ai/v1"] },
    ],
  },
  {
    key: "nvidia",
    label: "Nvidia NIM",
    category: "aggregator",
    protocol: "openai",
    docs: "https://build.nvidia.com/explore/discover",
    apiKeyUrl: "https://build.nvidia.com/",
    defaultModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
    canDisableThinking: false,
    directBlocked: true,
    endpoints: [
      { label: "NVIDIA NIM", url: "https://integrate.api.nvidia.com/v1/chat/completions", baseUrl: "https://integrate.api.nvidia.com/v1" },
    ],
    models: [
      { id: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", thinking: true, effortLevels: ["medium","high"], thinkingWire: {"off":{"reasoning_effort":"none"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://integrate.api.nvidia.com/v1"] },
      { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", name: "Nemotron 3.5 Super VL 120B", thinking: true, effortLevels: ["low","high"], thinkingWire: {"off":{"reasoning_effort":"none"},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"}}, thinkingBaseUrls: ["https://integrate.api.nvidia.com/v1"] },
      { id: "nvidia/nemotron-3.5-lightning-30b-a3b", name: "Nemotron 3.5 Lightning 30B" },
      { id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro", thinking: true, thinkingLevels: ["low","medium","high","max"], thinkingWire: {"low":{"reasoning_effort":"low"},"medium":{"reasoning_effort":"medium"},"high":{"reasoning_effort":"high"},"max":{"reasoning_effort":"max"},"off":{"reasoning_effort":"low"}}, thinkingBaseUrls: ["https://integrate.api.nvidia.com/v1"] },
      { id: "minimaxai/minimax-m3.1-flash", name: "MiniMax M3.1 Flash" },
      { id: "z-ai/glm-5.3-flash", name: "GLM-5.3 Flash" },
    ],
  },
  {
    key: "azureopenai",
    label: "Azure OpenAI",
    category: "aggregator",
    protocol: "azure-openai",
    docs: "https://learn.microsoft.com/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure",
    defaultModel: "gpt-6.2-sol",
    canDisableThinking: false,
    directBlocked: false,
    endpoints: [
    ],
    models: [
      { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", thinking: true, thinkingLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", thinking: true, thinkingLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-6-luna", name: "GPT-6 Luna", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-5.6-sol", name: "GPT-5.6 Sol", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-5.6-terra", name: "GPT-5.6 Terra", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
      { id: "gpt-chat-latest", name: "GPT-chat-latest", thinkingBaseUrls: [] },
      { id: "gpt-5.4-mini", name: "GPT-5.4 Mini", thinking: true, effortLevels: ["low","medium","high","xhigh"], thinkingBaseUrls: [] },
    ],
  },
  {
    key: "llm",
    label: "Custom (OpenAI-compatible)",
    category: "aggregator",
    protocol: "openai",
    canDisableThinking: true,
    directBlocked: false,
    keyOptional: true,
    endpoints: [
      { label: "LM Studio", url: "http://127.0.0.1:1234/v1/chat/completions", baseUrl: "http://127.0.0.1:1234/v1", docs: "https://lmstudio.ai/docs/developer/openai-compat" },
      { label: "Ollama", url: "http://127.0.0.1:11434/v1/chat/completions", baseUrl: "http://127.0.0.1:11434/v1", docs: "https://docs.ollama.com/api/openai-compatibility" },
      { label: "llama.cpp", url: "http://127.0.0.1:9931/v1/chat/completions", baseUrl: "http://127.0.0.1:9931/v1", docs: "https://github.com/ggml-org/llama.cpp/tree/master/tools/server" },
      { label: "koboldcpp", url: "http://127.0.0.1:5001/v1/chat/completions", baseUrl: "http://127.0.0.1:5001/v1", docs: "https://github.com/LostRuins/koboldcpp/wiki" },
      { label: "Rapid-MLX", url: "http://127.0.0.1:8000/v1/chat/completions", baseUrl: "http://127.0.0.1:8000/v1", docs: "https://github.com/raullenchai/Rapid-MLX" },
      { label: "LiteLLM", url: "http://127.0.0.1:4000/v1/chat/completions", baseUrl: "http://127.0.0.1:4000/v1", docs: "https://docs.litellm.ai/docs/" },
      { label: "9Router", url: "http://127.0.0.1:20128/v1/chat/completions", baseUrl: "http://127.0.0.1:20128/v1", docs: "https://github.com/decolua/9router" },
      { label: "OmniRoute", url: "http://127.0.0.1:20128/v1/chat/completions", baseUrl: "http://127.0.0.1:20128/v1", docs: "https://github.com/cheaper-inference/OmniRoute" },
      { label: "Together AI", url: "https://api.together.ai/v1/chat/completions", baseUrl: "https://api.together.ai/v1", docs: "https://docs.together.ai/docs/inference/openai-compatibility" },
      { label: "Fireworks AI", url: "https://api.fireworks.ai/inference/v1/chat/completions", baseUrl: "https://api.fireworks.ai/inference/v1", docs: "https://docs.fireworks.ai/tools-sdks/openai-compatibility" },
    ],
    models: [
    ],
  },
  {
    key: "volcengine",
    label: "Volcengine Coding Plan",
    category: "llm",
    protocol: "openai",
    docs: "https://docs.volcengine.com/docs/ark/coding-plan-personal-get-started",
    apiKeyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    defaultModel: "doubao-seed-evolving",
    canDisableThinking: true,
    directBlocked: true,
    hidden: true,
    endpoints: [
      { label: "Default", url: "https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions", baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3" },
    ],
    models: [
      { id: "doubao-seed-evolving", name: "Doubao Seed Evolving" },
      { id: "doubao-seed-2.1-pro", name: "Doubao Seed 2.1 Pro" },
      { id: "doubao-seed-2.1-lite", name: "Doubao Seed 2.1 Lite" },
      { id: "doubao-seed-2.0-mini", name: "Doubao Seed 2.0 Mini" },
      { id: "glm-5.4", name: "GLM-5.4" },
      { id: "glm-5.3-flash", name: "GLM-5.3 Flash" },
      { id: "deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214" },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
      { id: "kimi-k3.2-flash", name: "Kimi K3.2 Flash" },
    ],
  },
  {
    key: "alibaba",
    label: "Alibaba Bailian Token Plan",
    category: "llm",
    protocol: "openai",
    docs: "https://help.aliyun.com/model-studio/token-plan-personal-overview",
    apiKeyUrl: "https://bailian.console.aliyun.com/cn-beijing/subscription/token-plan/personal",
    defaultModel: "qwen3.8-flash",
    canDisableThinking: true,
    directBlocked: true,
    hidden: true,
    endpoints: [
      { label: "Default", url: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions", baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" },
    ],
    models: [
      { id: "qwen4-max", name: "Qwen4 Max", thinking: true, effortLevels: ["low","high","xhigh"], thinkingWire: {"off":{"enable_thinking":false},"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"},"xhigh":{"reasoning_effort":"xhigh"}}, thinkingBaseUrls: ["https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"] },
      { id: "qwen3.8-max", name: "Qwen 3.8 Max", thinking: true, thinkingWire: {"off":{"enable_thinking":false},"on":{"enable_thinking":true}}, thinkingBaseUrls: ["https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"] },
      { id: "qwen3.8-flash", name: "Qwen 3.8 Flash", thinking: true, thinkingWire: {"off":{"enable_thinking":false},"on":{"enable_thinking":true}}, thinkingBaseUrls: ["https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"] },
      { id: "deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214" },
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro 0813" },
      { id: "deepseek-v4-flash-0731", name: "DeepSeek V4 Flash 0731" },
      { id: "glm-5.4", name: "GLM-5.4" },
    ],
  },
] as const;

export const findProvider = (key: string): CatalogProvider | undefined => PROVIDER_CATALOG.find((p) => p.key === key);

export function catalogBaseUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return undefined;
    return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|messages|responses)$/, "");
  } catch { return undefined; }
}

export function catalogThinkingScopeMatches(baseUrl: string, policy: CatalogThinkingScope): boolean {
  const endpoint = catalogBaseUrl(baseUrl);
  if (!endpoint) return false;
  if (policy.thinkingBaseUrls?.includes(endpoint)) return true;
  const workspace = /^https:\/\/ws-[a-z0-9]+\.([a-z0-9-]+)\.maas\.aliyuncs\.com\/compatible-mode\/v1$/.exec(endpoint);
  return !!workspace && policy.thinkingWorkspaceRegions?.includes(workspace[1]) === true;
}

export type CatalogEndpointMatch =
  | { provider: CatalogProvider; endpoint: CatalogEndpoint; kind: "primary" | "compatibility" }
  | { provider: CatalogProvider; endpoint?: undefined; kind: "scoped" };

export function findCatalogEndpointMatch(baseUrl: string, protocol?: string): CatalogEndpointMatch | undefined {
  const endpoint = catalogBaseUrl(baseUrl);
  if (!endpoint) return undefined;
  const candidates = PROVIDER_CATALOG.filter(p => !protocol || p.protocol === protocol);
  const explicit: CatalogEndpointMatch[] = [];
  for (const provider of candidates) {
    const primary = provider.endpoints.find(e => catalogBaseUrl(e.baseUrl) === endpoint);
    if (primary) explicit.push({ provider, endpoint: primary, kind: "primary" });
    else {
      const compatibility = provider.compatibilityEndpoints?.find(e => catalogBaseUrl(e.baseUrl) === endpoint);
      if (compatibility) explicit.push({ provider, endpoint: compatibility, kind: "compatibility" });
    }
  }
  if (explicit.length) return explicit.length === 1 ? explicit[0] : undefined;
  // Verified product scopes identify the provider, not a preset or relay target.
  const scoped = candidates.filter(p => p.key !== "llm" &&
    [...p.models, ...(p.thinkingWireIf ?? [])].some(rule => catalogThinkingScopeMatches(endpoint, rule)));
  return scoped.length === 1 ? { provider: scoped[0], kind: "scoped" } : undefined;
}

export function findCatalogProviderByEndpoint(baseUrl: string, protocol?: string): CatalogProvider | undefined {
  const provider = findCatalogEndpointMatch(baseUrl, protocol)?.provider;
  return provider?.key === "llm" ? undefined : provider;
}

// Historical payloads are JSON: object key order has no meaning, array order does.
export function catalogThinkingPayloadEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, i) => catalogThinkingPayloadEquals(value, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(right, key) && catalogThinkingPayloadEquals(left[key], right[key]));
}

export function findCatalogThinkingPolicy(provider: CatalogProvider | undefined, model: string, baseUrl?: string) {
  if (!provider) return undefined;
  const endpoint = baseUrl?.trim() || provider.endpoints[0]?.baseUrl;
  if (!endpoint) return undefined;
  const preset = provider.models.find(row => row.id === model);
  if (preset) {
    return catalogThinkingScopeMatches(endpoint, preset) ? preset : undefined;
  }
  const rule = provider.thinkingWireIf?.find(row => new RegExp(row.pattern).test(model));
  if (!rule || !catalogThinkingScopeMatches(endpoint, rule)) return undefined;
  return { thinkingWire: rule.wire, thinkingLevels: undefined, effortLevels: rule.effortLevels, fixedTemperature: rule.fixedTemperature };
}
