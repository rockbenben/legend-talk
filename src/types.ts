export interface Character {
  id: string;
  domain: string[];
  avatar: string;
  color: string;
  systemPrompt: string;
}

export type ThinkingLevel = 'auto' | 'off' | 'low' | 'medium' | 'high';

export interface ModelOption {
  id: string;
  name: string;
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

/** Handoff from opening panel selection to later moderation. */
export interface RoundtableBrief {
  goal: string;
  deliverable: string;
  question: string;
  seats: { id: string; contribution: string }[];
}

export type RoundtableFocusMode = 'refine' | 'replace';
export type RoundtableStatus = 'continue' | 'chair' | 'done' | 'pause';

export interface RoundSelection {
  speakers: string[];
  question: string;
  /** Nominations and manual single-round continuations stop after the host, even on retry. */
  singleRound?: true;
  /** Preserve the isolated opening on interruption or retry. */
  phase?: 'opening';
  /** Moderator decision only. */
  status?: RoundtableStatus;
  reason?: string;
  /** A verified reference to an existing speech, carried into the next turn. */
  grounding?: { statementId: string; bearing: string };
}

export interface Message {
  id: string;
  role: 'user' | 'character';
  characterId?: string;
  content: string;
  timestamp: number;
  /**
   * For a later chair intervention, the prior focus at the time it was sent.
   * Presence identifies a focus draft rather than the original opening turn.
   * Older saved conversations may carry the full previous draft here.
   */
  focusSnapshot?: string;
  /** The chair chose to narrow or replace the agenda explicitly. */
  focusMode?: RoundtableFocusMode;
  /** The goal this focus card is narrowing (verbatim chair text). */
  focusRoot?: string;
  /** Confirmed wording of an edited chair draft, kept when its card is replaced. */
  focusDirective?: string;
  /** Moderator: proposed next round. Participant: actual selection for this round. */
  roundSelection?: RoundSelection;
  /** A selected participant finished streaming; a stopped partial turn stays retryable. */
  roundSpeechComplete?: true;
  /** Distinguishes a new interrupted synthesis from a pre-checkpoint transcript. */
  moderatorPending?: true;
}

export interface PanelTask {
  id: string;
  task: string;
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
  /** Absent on manual roundtables and conversations created before adaptive scheduling. */
  roundtableMode?: 'adaptive';
  roundtableBrief?: RoundtableBrief;
  /** Optional chair instructions for seated guests, for the current topic. */
  panelTasks?: PanelTask[];
  /** New user-selected seats get a turn at the next eligible round. */
  pendingPanelists?: string[];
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
