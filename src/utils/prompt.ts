import { isCatalogRelayEndpoint } from '../adapters/endpoints';
import { useSettingsStore } from '../stores/settings';
import { flushConversationStorage, useConversationStore } from '../stores/conversations';
import { getAdapter } from '../adapters/registry';
import type { LLMAdapter, RoundtableBrief } from '../types';
import { isRoundtableBrief } from './roundtable';
import { findProvider } from '../adapters/providerCatalog.generated';
import { STALL_TIMEOUT_MS } from '../adapters/sse';
const DIRECTIVE = ' Address the topic directly, using the role and voice described above. Skip pleasantries and filler.';

export const ROUNDTABLE_SUFFIX = `\n\nYou are a participant in a roundtable. The chair sets the topic at the start of the opening user message. Check other speakers' assumptions against the chair's stated facts before building on them.

Start your first paragraph with the claim itself or a question that tests a specific premise. Skip greetings, praise for earlier speakers, and announcements of what you intend to discuss.

Use the next paragraph to test that idea against a concrete case or draw out a new consequence. Connect to an earlier speaker only where it advances your point. Speak only for yourself and leave the synthesis to the moderator. Write 2 to 4 focused paragraphs in your usual vocabulary and sentence rhythm.`;

export const MODERATOR_SYSTEM_PROMPT = `You are the moderator, not a panelist. The chair (the user) decides what to discuss and can supply facts, change the scope or nominate a guest. Between these interventions you decide which unresolved question, if any, is worth another turn. You do not argue for a personal position. Be concise, fair, and use the participants’ language.

After each round, say what the new contributions change or confirm. Identify the evidence, assumptions and any material disagreement. Name a speaker only where it clarifies a useful perspective; do not recap the turn order.`;

const LANG_NAMES: Record<string, string> = {
  en: 'English', zh: 'Simplified Chinese (简体中文)', 'zh-Hant': 'Traditional Chinese (繁體中文)',
  ja: 'Japanese (日本語)', ko: 'Korean (한국어)', es: 'Spanish (Español)',
  pt: 'Portuguese (Português)', fr: 'French (Français)', de: 'German (Deutsch)',
  it: 'Italian (Italiano)', ru: 'Russian (Русский)', ar: 'Arabic (العربية)',
  tr: 'Turkish (Türkçe)', hi: 'Hindi (हिन्दी)', id: 'Indonesian (Bahasa Indonesia)',
  vi: 'Vietnamese (Tiếng Việt)', th: 'Thai (ไทย)', bn: 'Bengali (বাংলা)',
};

export function getLangInstruction(lang: string): string {
  const name = LANG_NAMES[lang] || LANG_NAMES[lang.split('-')[0]] || 'English';
  return ` Always respond in ${name}.`;
}

export function buildSystemPrompt(rolePrompt: string, lang: string, suffix = ''): string {
  return rolePrompt + suffix + DIRECTIVE + getLangInstruction(lang);
}

/**
 * Resolve adapter, apiKey, and model from current settings.
 * Returns null if any is missing.
 */
/**
 * 测连接：发一次【最小的真实请求】，走的就是聊天那条路。
 *
 * 不去打 /models 之类的旁路端点 —— 那种探测通了也不代表能聊：路径不同、很多
 * 厂商的 key 权限也不同，绿灯之后第一条消息照样失败。这里连模型名、思考参数、
 * 自定义地址、CORS 代理都是正式请求的那一份，绿了就是真能用。
 *
 * 拿到第一个 token 就 abort：验证的是「这条链路通不通」，不是让模型把话说完，
 * 没必要为一次点击烧完整回复的 token。
 *
 * ⚠ 耐心与正式请求【同一档】（STALL_TIMEOUT_MS），不能另设一个更短的。两个
 * 适配器都只吐【可见文本】增量（Anthropic 丢掉 thinking_delta，Gemini 过滤
 * thought:true 的 part），所以「第一个 token」是把思考时间整个算在内的：高档
 * 思考下等上一两分钟很正常。给短了，测出来的是「这台机器慢」而不是「这条链路
 * 不通」，而界面会把它显示成连接失败 —— 一份完全好用的配置被判红。
 *
 * 失败时把原始错误抛出去（适配器已经把它整成 `[401] …` 这种带状态码的形状），
 * 由调用方决定怎么显示 —— 只回一个 boolean 会把「key 错了」和「地址不通」
 * 压成同一句没用的「连接失败」。
 */
export async function probeConnection(
  provider: NonNullable<ReturnType<typeof resolveProvider>>,
  timeoutMs = STALL_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // 外部取消挂到同一个 controller 上：超时与用户手动停止走同一条收尾路径。
  // 需要这个口子是因为耐心给到了 3 分钟 —— 没有它，链路通着却不出字的时候，
  // 界面上就是一个转三分钟、点不动的按钮。
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for await (const _chunk of provider.adapter.chat({
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      model: provider.model,
      apiKey: provider.apiKey,
      corsProxy: provider.corsProxy,
      thinkingLevel: provider.thinkingLevel,
      signal: controller.signal,
    })) {
      break;
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    // break 之后 fetch 的响应体还开着 —— 显式 abort 掉，别把连接挂在那里。
    controller.abort();
  }
}

/** 内置的那台公共中转。留空即用它；用户可在设置里换成自建的。 */
export const DEFAULT_CORS_PROXY = 'https://cors.api2026.workers.dev';

/** 这个地址【是不是官方地址】—— 适配器自己的默认地址，或它列出的官方变体之一。 */
export function isOfficialUrl(adapter: LLMAdapter, url: string | undefined): boolean {
  const u = url?.trim().replace(/\/+$/, '');
  if (!u) return true; // 留空 = 用官方默认
  return isCatalogRelayEndpoint(adapter.id, u);
}

/**
 * 这一跳中转【转不转得了】当前这个地址。
 *
 * 内置的公共中转按 host 白名单转发：自填的自建网关既不在名单里，局域网地址它
 * 也根本够不着，转过去只会拿到 400；更要紧的是，把可能带 ?token=SECRET 的自建
 * 地址交给第三方中转本身就是泄露。所以「内置中转 + 自填地址」这一种组合退回直连。
 *
 * 用户换成自建中转（corsProxy 不是内置那台）则是另一回事：那台机器归他所有、
 * 白名单由他声明 —— 照发。这正是两轴解耦要支持的场景。
 */
export function proxyWouldServe(adapter: LLMAdapter, url: string | undefined, corsProxy: string): boolean {
  const usesBuiltin = !corsProxy.trim() || corsProxy.trim().replace(/\/+$/, '') === DEFAULT_CORS_PROXY;
  return !usesBuiltin || isOfficialUrl(adapter, url);
}

/**
 * 「这家配好了吗」—— resolveProvider 与界面上那条未配置横幅的【同一份判据】。
 *
 * 抄成两份的下场是两个闸门各说各话：横幅说没配好、发送却放行（或反过来）。
 * 曾经就是三份（这里、ChatView、ChatPage），只是碰巧对得上；目录里再多一家
 * keyOptional，界面那两份就会漏。
 */
export function isProviderConfigured(s: { defaultProvider: string; apiKeys: Record<string, string>; customBaseUrl: string }): boolean {
  // Custom 的凭据是【地址】本身，不是 key。
  if (s.defaultProvider === 'llm') return !!s.customBaseUrl.trim();
  // 「地址即凭据」的自建网关 / 本地推理：本地模型根本没有 key 这个概念，
  // 卡住只会逼用户随便编一个字符串糊弄过去。判据取自目录。
  if (findProvider(s.defaultProvider)?.keyOptional) return true;
  return !!s.apiKeys[s.defaultProvider]?.trim();
}

export function resolveProvider(settings = useSettingsStore.getState()) {
  let adapter = getAdapter(settings.defaultProvider);
  if (!adapter) return null;

  // ⚠ 'llm' 是【目录 key】，与 PROVIDER_GROUPS 里那个叫 'custom' 的分组 id 同名
  // 不同物。此处比的是 provider id —— 曾经写成 'custom'，改名后这一行恒 false，
  // 表现是自定义 provider 的 baseUrl 永远不注入、请求打到空地址。
  const isCustom = adapter.id === 'llm';

  if (!isProviderConfigured(settings)) return null;

  // Custom provider: inject user's base URL, require it
  if (isCustom) {
    if (!adapter.withBaseUrl) return null;
    adapter = adapter.withBaseUrl(settings.customBaseUrl.trim());
  }

  // A regional endpoint the user picked, or a gateway they typed. Cloning keeps
  // models / thinking shape / links — only the host moves.
  // 每家都给这个逃生口（包括 claude / gemini 两个原生适配器）：谁会被上游按
  // origin 拦无法预判，逐个手发必然漏掉最需要它的人。
  const override = settings.baseUrlByProvider?.[settings.defaultProvider]?.trim();
  // ⚠ 判「是不是官方地址」必须拿【换址【前】的适配器】比 —— 换完之后它的
  // baseUrl 就是用户填的那个，比出来永远是"官方"，中转的那道闸等于不存在。
  const official = adapter;
  if (!isCustom && override && adapter.withBaseUrl) {
    adapter = adapter.withBaseUrl(override.replace(/\/+$/, ''));
  }

  const apiKey = settings.apiKeys[settings.defaultProvider] || '';

  const model = settings.defaultModel || adapter.defaultModel || (adapter.models[0]?.id ?? '');

  // 中转与地址是【正交】的两轴：地址决定打哪儿，这个开关决定走不走那一跳。
  // 唯一的组合限制在 proxyWouldServe —— 内置的那台公共中转按 host 白名单转发，
  // 自填地址它既够不着（局域网）也不放行（不在名单），而且把可能带 ?token=SECRET
  // 的自建网关地址交给第三方中转本身就是泄露。这种组合【退回直连】而不是报错：
  // 用户要的是"用我的网关"，中转只是他没用上的那一档。
  const useCors =
    !isCustom &&
    settings.corsEnabled[settings.defaultProvider] &&
    proxyWouldServe(official, override, settings.corsProxy);
  // Strip trailing slashes — the proxy rejects "proxy.com//https://..." with a 400.
  const corsProxy = useCors ? (settings.corsProxy || DEFAULT_CORS_PROXY).replace(/\/+$/, '') : undefined;
  return { adapter, apiKey, model, lang: settings.language, corsProxy, thinkingLevel: settings.thinkingLevel };
}

/** A character the panel may be built from, plus the names it is known by. */
export interface SummonCandidate {
  id: string;
  domain: string;
  lens?: string;
  /** Display names in every language the model might answer in. */
  names?: string[];
}

export interface SummonResult {
  /** Catalogue ids to seat at the table, already validated. */
  ids: string[];
  brief?: RoundtableBrief;
  /**
   * Why the panel is empty:
   *  - 'ok'       — ids are populated.
   *  - 'no-match' — a list came back, but nothing in it is a known character.
   *  - 'no-list'  — the reply contained no list we could read at all.
   *
   * The two failure causes need different words to the user: one is the
   * catalogue, the other is the model. Telling both "no matching characters
   * found" sends the user off rewriting the topic when the topic was fine.
   */
  reason: 'ok' | 'no-match' | 'no-list';
  /** The model's raw reply — shown verbatim so a failed summon is diagnosable. */
  raw: string;
}

/**
 * Read the panel out of the model's reply.
 *
 * The reply is NOT guaranteed to be a bare JSON array. Models add a sentence of
 * reasoning first, and that sentence often carries its own brackets — "the
 * topic spans [urban, rural] issues, so I pick [...]". Taking the FIRST
 * bracket group (the old behaviour) then reads the wrong group and throws the
 * real answer away; the user is told no character matched their topic while a
 * perfectly good list sits further down the reply.
 *
 * So: collect every group, keep the ones that parse as an array of strings,
 * and prefer the first group with enough distinct known characters to seat a panel.
 *
 * Tokens are matched by id AND by display name. A model answering in the
 * conversation's language answers with names ("苏格拉底"), not the catalogue's
 * English slugs, and those must not be thrown away either.
 */
export function parseSummonReply(reply: string, chars: Array<{ id: string; names?: string[] }>): SummonResult {
  const raw = reply.trim();
  const objectText = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? raw;
  if (objectText.startsWith('{')) {
    try {
      const value: unknown = JSON.parse(objectText);
      if (isRoundtableBrief(value) && value.seats.every(seat => chars.some(c => c.id === seat.id))) {
        return { ids: value.seats.map(seat => seat.id), brief: value, reason: 'ok', raw };
      }
    } catch { /* Fall through to the legacy array format. */ }
  }
  const groups = raw.match(/\[[\s\S]*?\]/g) ?? [];
  const arrays: string[][] = [];
  for (const group of groups) {
    try {
      const parsed = JSON.parse(group);
      if (!Array.isArray(parsed)) continue;
      const strings = parsed.filter((x): x is string => typeof x === 'string');
      if (strings.length) arrays.push(strings);
    } catch {
      // Not JSON — e.g. "[Socrates] and [Confucius]". Keep looking.
    }
  }
  if (!arrays.length) return { ids: [], reason: 'no-list', raw };

  const lookup = buildNameLookup(chars);
  let single: string[] = [];
  for (const arr of arrays) {
    const ids: string[] = [];
    for (const token of arr) {
      const id = lookup(token);
      if (id && !ids.includes(id)) ids.push(id);
    }
    if (ids.length >= 2) return { ids: ids.slice(0, 5), reason: 'ok', raw };
    if (ids.length && !single.length) single = ids;
  }
  if (single.length) return { ids: single, reason: 'ok', raw };
  // A list came back — it just doesn't name anyone we know.
  return { ids: [], reason: 'no-match', raw };
}

function buildNameLookup(chars: Array<{ id: string; names?: string[] }>) {
  const exact = new Map<string, string>();
  for (const c of chars) {
    exact.set(c.id.toLowerCase(), c.id);
    for (const n of c.names ?? []) {
      const key = n.trim().toLowerCase();
      if (key) exact.set(key, c.id);
    }
  }
  const strip = /^["'“”‘’「」『』()（）\s]+|["'“”‘’「」『』()（）\s]+$/g;
  return (token: string): string | undefined => {
    const cleaned = token.replace(strip, '').toLowerCase();
    if (!cleaned) return undefined;
    const hit = exact.get(cleaned);
    if (hit) return hit;
    // "Socrates (苏格拉底)" / "孔子（Confucius）" — the name sits inside a
    // decorated token. Longest name wins so "Sun Tzu" beats "Sun". Short
    // names are left out: two-letter CJK names ("老子") occur in ordinary
    // prose far too often to be safe here.
    let best: { id: string; len: number } | undefined;
    for (const [key, id] of exact) {
      if (key.length < 3) continue;
      if (!cleaned.includes(key)) continue;
      if (!best || key.length > best.len) best = { id, len: key.length };
    }
    return best?.id;
  };
}

/**
 * Suggest 3-5 characters for a roundtable on the given topic.
 * Returns the catalogue ids to seat, plus why the panel is empty when it is.
 */
export async function suggestCharacters(
  topic: string,
  provider: NonNullable<ReturnType<typeof resolveProvider>>,
  allChars: SummonCandidate[],
  signal?: AbortSignal,
  prepareBrief = false,
): Promise<SummonResult> {
  const charList = prepareBrief
    ? allChars.map(c => [c.id, c.domain, c.names?.[0], c.lens].filter(Boolean).join(' | ')).join('\n')
    : allChars.map(c => c.id + ' [' + c.domain + ']').join(', ');
  const system = prepareBrief
    ? 'You are the neutral host of a roundtable, preparing the same session you will later moderate. '
      + 'Use the chair’s actual request to infer the goal, what a useful answer must deliver, and a first question that starts answering it. '
      + 'Do not turn assumptions about the chair into facts. Choose 3 to 5 complementary participants from the supplied catalog, in useful speaking order. '
      + 'Use their particular angle, not just broad categories or fame. Include an outside angle only if it changes the answer, '
      + 'and give each participant a distinct, task-specific contribution. Return only one JSON object with this shape: '
      + '{"goal":"chair’s objective","deliverable":"what would answer it","question":"first question",'
      + '"seats":[{"id":"catalog-id","contribution":"specific assignment"}]}. Use catalog IDs exactly. '
      + 'Write all other fields in the chair’s language, each as one short single line. Do not invent participants.'
    : 'You select 3-5 participants for a roundtable discussion. Each candidate is listed as "id [domain]". '
      + 'Choose complementary viewpoints and return only a JSON array of catalog IDs.';
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: system },
    { role: 'user', content: 'Topic: ' + topic + '\n\nAvailable participants (catalog data):\n' + charList },
  ];

  let result = '';
  for await (const token of provider.adapter.chat({
    messages,
    model: provider.model,
    apiKey: provider.apiKey,
    corsProxy: provider.corsProxy,
    signal,
  })) {
    result += token;
  }

  return parseSummonReply(result, allChars);
}

/**
 * Stream a response from the LLM and write tokens into a conversation message.
 */
export async function streamResponse(
  conversationId: string,
  characterId: string | undefined,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  provider: NonNullable<ReturnType<typeof resolveProvider>>,
  signal?: AbortSignal,
  existingMessageId?: string,
  streamOptions?: { visibleContent: (raw: string, streaming?: boolean) => string; complete: (raw: string) => void },
): Promise<boolean> {
  // Builders return [] when the conversation vanished mid-flight (e.g. deleted during
  // a roundtable). Nothing to send — don't create a phantom bubble or POST empty messages.
  if (messages.length === 0) return false;

  const store = useConversationStore.getState();
  const msgId = existingMessageId ?? store.addMessage(conversationId, 'character', '', characterId);

  // Update the transcript about every 50ms. Conversation storage coalesces
  // these updates before JSON serialization and flushes at the end of a turn.
  let accumulated = '';
  let delivered = false;
  let lastFlushed = '';
  let lastFlushAt = 0;
  const FLUSH_MS = 50;
  const flush = () => {
    const visible = streamOptions ? streamOptions.visibleContent(accumulated) : accumulated;
    if (visible === lastFlushed) return;
    useConversationStore.getState().updateMessageContent(conversationId, msgId, visible, true);
    lastFlushed = visible;
    lastFlushAt = Date.now();
  };
  try {
    for await (const token of provider.adapter.chat({
      messages,
      model: provider.model,
      apiKey: provider.apiKey,
      corsProxy: provider.corsProxy,
      thinkingLevel: provider.thinkingLevel,
      sessionId: conversationId,
      signal,
    })) {
      if (signal?.aborted) return false;
      accumulated += token;
      if (Date.now() - lastFlushAt >= FLUSH_MS) {
        // Conversation deleted mid-stream — stop consuming so the underlying
        // connection is cancelled instead of billing tokens into the void.
        if (!useConversationStore.getState().getConversation(conversationId)) return false;
        flush();
      }
    }
  } finally {
    // Always flush pending tokens — on success, abort, or error — so partial
    // output is preserved (matches prior "save what you got" semantics).
    flush();
    // Strip self-referential name tag that models sometimes prepend (e.g. "[拿破仑]: ...")
    // Limit bracket content to 1-20 chars to avoid stripping legitimate bracketed text.
    // Runs in finally so a stopped/aborted partial message is cleaned too.
    const visible = streamOptions ? streamOptions.visibleContent(accumulated, !!signal?.aborted) : accumulated;
    const cleaned = visible.replace(/^\[[^\]]{1,20}\]:\s*/, '');
    delivered = !!cleaned.trim();
    if (cleaned !== lastFlushed) {
      useConversationStore.getState().updateMessageContent(conversationId, msgId, cleaned);
    }
    flushConversationStorage();
  }
  if (signal?.aborted || !delivered || !useConversationStore.getState().getConversation(conversationId)) return false;
  streamOptions?.complete(accumulated);
  return true;
}
