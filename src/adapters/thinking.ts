import { normalizeNativeAdapterBaseUrl } from './endpoints';
import type { ThinkingLevel } from '../types';
import { catalogThinkingPayloadEquals, findCatalogThinkingPolicy, findProvider } from './providerCatalog.generated';

/** 判断当前模型是否为目录之外的用户手填自定义模型。 */
export function isCustomModel(providerId: string | undefined, model: string | undefined): boolean {
  if (!providerId || !model) return false;
  const p = findProvider(providerId);
  return Boolean(p && !p.models.some((m) => m.id === model));
}

export function catalogWire(id: string | undefined, model?: string, baseUrl?: string) {
  const target = id && baseUrl ? normalizeNativeAdapterBaseUrl(id, baseUrl) : baseUrl;
  return id && model ? findCatalogThinkingPolicy(findProvider(id), model, target)?.thinkingWire : undefined;
}

export function catalogRequestThinking(id: string, model: string, baseUrl: string, level?: ThinkingLevel) {
  const wire = catalogWire(id, model, baseUrl);
  if (!wire) return undefined;
  const listed = !isCustomModel(id, model);
  const requested = level ?? (listed ? 'off' : 'auto');
  if (requested === 'auto') return listed ? wire.off : undefined;
  if (requested === 'off') return wire.off;
  return wire.on ?? wire[requested] ?? (listed ? wire.off : undefined);
}

/**
 * 「关」档实际要发出去的那份字段，算不算【真的不思考】。
 *
 * 只认叶子值：false / 0 / none / disabled / off 是真关闭（qwen 的
 * `enable_thinking:false`、openai 的 `reasoning_effort:"none"`、claude 的
 * `thinking:{type:"disabled"}` 都落在这一侧）；而 `{"reasoning_effort":"low"}`、
 * `thinking:{type:"between_tools"}`、`{thinking:{type:"enabled"},…}` 那些是
 * 「发的是最低档、模型还在推理」，账单上并没有省下来。
 *
 * undefined（这家这个 SKU 根本没有关闭形态）算【不算】—— 什么都不发既可能是
 * 「服务端默认就关」，也可能是「关不掉」，目录当前不区分这两种，从严按还在想处理：
 * 少说一句「更快更省」不伤人，说了而账单照跑才是真坑。
 */
function isRealOff(wire: Record<string, unknown> | undefined): boolean {
  if (!wire) return false;
  const leaves = (v: unknown): unknown[] => (v !== null && typeof v === "object" ? Object.values(v).flatMap(leaves) : [v]);
  const vs = leaves(wire);
  return vs.length > 0 && vs.every((v) => v === false || v === 0 || (typeof v === "string" && ["none", "disabled", "off"].includes(v.toLowerCase())));
}

const LEVELS = ['low', 'medium', 'high'] as const;

export function isBinaryThinkingModel(id: string | undefined, model?: string, baseUrl?: string) {
  return !!catalogWire(id, model, baseUrl)?.on;
}

export function canDisableThinking(id: string | undefined, model?: string, baseUrl?: string) {
  if (!model) return (id ? findProvider(id)?.canDisableThinking : undefined) !== false;
  const wire = catalogWire(id, model, baseUrl);
  return !wire || isRealOff(wire.off);
}

export function selectableThinkingLevels(id: string | undefined, model?: string, baseUrl?: string): ThinkingLevel[] {
  const wire = catalogWire(id, model, baseUrl);
  return wire ? LEVELS.filter(l => Boolean(wire[l]) && !catalogThinkingPayloadEquals(wire[l], wire.off)) : [];
}

export function clampThinkingLevel(id: string | undefined, model: string | undefined, level: ThinkingLevel, baseUrl?: string): ThinkingLevel {
  if (level === 'off' || level === 'auto' || !model) return level === 'auto' && !isCustomModel(id, model) ? 'off' : level;
  const wire = catalogWire(id, model, baseUrl);
  if (wire?.on || wire?.[level]) return level;
  return isCustomModel(id, model) ? 'auto' : 'off';
}

export function thinkingSelectValue(id: string | undefined, model: string | undefined, level: ThinkingLevel, baseUrl?: string): 'on' | ThinkingLevel {
  if (level !== 'off' && level !== 'auto') {
    const wire = catalogWire(id, model, baseUrl);
    if (wire?.on) return 'on';
    if (wire?.[level] && catalogThinkingPayloadEquals(wire[level], wire.off)) return 'off';
  }
  return clampThinkingLevel(id, model, level, baseUrl);
}
