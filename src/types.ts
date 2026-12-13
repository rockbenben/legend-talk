export interface Character {
  id: string;
  domain: string[];
  avatar: string;
  color: string;
  systemPrompt: string;
}

export type ThinkingLevel = 'auto' | 'off' | 'low' | 'medium' | 'high';

/** 各档位该往请求体里合并的字段。缺档位键 = 该档位不发任何参数。 */
export type ThinkingWire = Partial<Record<ThinkingLevel, Record<string, unknown>>>;

/** 按模型 ID 正则匹配的目录条件思考形态。 */
export interface ThinkingWireRule {
  pattern: string;
  wire?: ThinkingWire;
}

export interface ModelOption {
  id: string;
  name: string;
  /**
   * 该 SKU 的思考参数线格式。缺省 = 不发任何思考参数（已知不思考，或这家没有
   * 已知的线格式 —— 两种都不该乱发）。缺 'off' 键 = 关闭态也不发，厂商没有关闭
   * 值时由最低档承担。
   *
   * 逐 SKU 而不是逐 provider：同一家的形态可以不同（Kimi K3 收顶层
   * reasoning_effort，K2.x 收 thinking:{type}），一个 provider 一种形态表达不了 ——
   * 上一版就是靠 modelOverrides 打补丁绕过去的。
   */
  thinkingWire?: ThinkingWire;
}

export interface ChatParams {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  model: string;
  apiKey: string;
  corsProxy?: string;
  thinkingLevel?: ThinkingLevel;
  sessionId?: string;
  signal?: AbortSignal;
}

/** A provider-official host the user can switch to — regional variants
 *  (mainland / international) or billing variants (pay-as-you-go / token plan).
 *  `endpoints[0].url` must equal the adapter's own `baseUrl` so the default
 *  reads as "selected" without storing anything. */
export interface EndpointOption {
  label: string;
  url: string;
}

export interface LLMAdapter {
  id: string;
  name: string;
  models: ModelOption[];
  /**
   * 开箱默认型号 = 目录的 defaultModel（上游按负载精挑的那一档），不是
   * models[0] —— 清单首行常常【故意不是】默认（claude 首行是 opus 旗舰档、
   * tokenhub 首行是 preview 滚动别名），拿首行当默认会把新用户直接放到
   * 最贵或行为不稳的档上。缺省（自定义 llm / 目录没标）时调用方退回首行。
   */
  defaultModel?: string;
  docsUrl?: string;
  apiKeyUrl?: string;
  group?: string;
  /**
   * 默认在服务商选择器里隐藏（来自目录的 hidden 字段）—— 当前是火山方舟
   * Coding Plan 与阿里百炼 Token Plan 两个订阅套餐端点：官方称仅限 AI 编程工具
   * 交互式使用，允许范围之外调用可能被封停订阅或账号 / API Key。只是【默认 UI
   * 过滤】：已选中它的存档、导入的设置、解析、发请求一律照常工作，高级开关放出。
   */
  hidden?: boolean;
  /**
   * 这个 SKU 有没有已知的思考形态 —— 界面据此决定要不要显示思考控件。
   * 省略 = 恒为真（claude 原生适配器：它对任何在册或手填的型号都算得出形态）。
   */
  supportsThinking?(model: string): boolean;
  /**
   * 当前打的地址，与 withBaseUrl 配套。两者【与中转开关正交】：这里决定打哪个
   * 地址，中转只决定走不走那一跳 —— 用户既可以「官方地址 + 走中转」，也可以
   * 「自建网关 + 直连」。逃生口发给每一家而不是逐个手发：谁会被上游按 origin
   * 拦无法预判，手发必然漏掉最需要它的人。
   */
  baseUrl?: string;
  withBaseUrl?(url: string): LLMAdapter;
  /** 官方端点变体（地域 / 计费线）。少于两条时界面不渲染选择行。 */
  endpoints?: EndpointOption[];
  chat(params: ChatParams): AsyncGenerator<string>;
}

export interface Message {
  id: string;
  role: 'user' | 'character';
  characterId?: string;
  content: string;
  timestamp: number;
  /**
   * For chair intervention messages (role: 'user' past the first), the focus card
   * content that existed at the moment this message was sent. Retry uses it to
   * rebuild the focus card as `focusSnapshot + this.content`, preserving the
   * chair's focus edits up to (but not including) this intervention.
   */
  focusSnapshot?: string;
}

export interface Conversation {
  id: string;
  type: 'single' | 'roundtable';
  title?: string;
  /**
   * The title this conversation was CREATED with, kept so "is the title still
   * the default?" can be answered without comparing localized strings — a
   * template roundtable is named after the template in the language of the
   * moment, and the UI language may have changed since.
   */
  defaultTitle?: string;
  templateId?: string;
  characters: string[];
  messages: Message[];
  createdAt: number;
  updatedAt: number;
}

export interface Settings {
  apiKeys: Record<string, string>;
  defaultProvider: string;
  defaultModel: string;
  language: string;
  theme: 'light' | 'dark';
  corsProxy: string;
  thinkingLevel: ThinkingLevel;
}
