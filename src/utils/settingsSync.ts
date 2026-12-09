import { getAdapter, getAllAdapters, PROVIDER_ID_MIGRATIONS } from '../adapters/registry';
import { providerSelection, type CustomCharacter, type SettingsState } from '../stores/settings';
import type { ThinkingLevel } from '../types';
import { decrypt, encrypt } from './crypto';
import { DEFAULT_CORS_PROXY, resolveProvider } from './prompt';
import { safeHttpUrl } from './url';

type Fields = Record<string, unknown>;

function record(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

function providerId(id: string) {
  return hasOwn(PROVIDER_ID_MIGRATIONS, id) ? PROVIDER_ID_MIGRATIONS[id] : id;
}

function providerMap<T>(value: unknown, valid: (v: unknown) => v is T): Record<string, T> {
  const entries = record(value);
  const result: Record<string, T> = {};
  for (const [key, item] of Object.entries(entries)) {
    const id = providerId(key);
    if (getAdapter(id) && (key === id || !hasOwn(entries, id)) && valid(item)) result[id] = item;
  }
  return result;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isThinking = (v: unknown): v is ThinkingLevel =>
  v === 'auto' || v === 'off' || v === 'low' || v === 'medium' || v === 'high';
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';

function address(value: unknown): string {
  if (isString(value) && !value.trim()) return '';
  const url = safeHttpUrl(value);
  if (!url) throw new Error('Invalid settings endpoint');
  return url;
}

function characters(value: unknown): CustomCharacter[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const c = record(item);
    if (!isString(c.id) || !c.id.startsWith('custom-') || !isString(c.displayName) ||
        !c.displayName.trim() || !isString(c.systemPrompt) || !c.systemPrompt.trim()) return [];
    const domain = Array.isArray(c.domain) ? c.domain.filter(isString) : [];
    return [{
      id: c.id, displayName: c.displayName, systemPrompt: c.systemPrompt,
      domain: domain.length ? domain : ['custom'],
      avatar: isString(c.avatar) ? c.avatar : '👤', color: isString(c.color) ? c.color : 'blue',
      era: isString(c.era) ? c.era : undefined,
    }];
  });
}

export function prepareSettingsImport(config: Fields, keys: Fields, current: SettingsState) {
  const selected = isString(config.defaultProvider) ? providerId(config.defaultProvider) : undefined;
  const next = { ...current, ...(selected && getAdapter(selected) ? providerSelection(current, selected) : {}) };
  if (selected === undefined || getAdapter(selected)) {
    if (isString(config.defaultModel)) next.defaultModel = config.defaultModel;
    if (isThinking(config.thinkingLevel)) next.thinkingLevel = config.thinkingLevel;
  }
  next.modelByProvider = { ...next.modelByProvider, ...providerMap(config.modelByProvider, isString), [next.defaultProvider]: next.defaultModel };
  next.thinkingByProvider = { ...next.thinkingByProvider, ...providerMap(config.thinkingByProvider, isThinking), [next.defaultProvider]: next.thinkingLevel };
  if (isString(config.language)) next.language = config.language;
  if (config.theme === 'light' || config.theme === 'dark') next.theme = config.theme;
  if (typeof config.roundtableRounds === 'number' && Number.isInteger(config.roundtableRounds) &&
      config.roundtableRounds >= 1 && config.roundtableRounds <= 10) next.roundtableRounds = config.roundtableRounds;

  const incomingKeys = providerMap(keys, (v): v is string => isString(v) && !!v.trim());
  const baseUrls = providerMap(config.baseUrlByProvider, (_): _ is unknown => true);
  const rawRelayFlags = providerMap(config.corsEnabled, (_): _ is unknown => true);
  const relayFlags = providerMap(config.corsEnabled, isBoolean);
  next.apiKeys = { ...current.apiKeys };
  next.baseUrlByProvider = { ...current.baseUrlByProvider };
  next.corsEnabled = { ...current.corsEnabled, ...relayFlags };
  if (config.corsProxy !== undefined) next.corsProxy = address(config.corsProxy);
  if (config.customBaseUrl !== undefined) next.customBaseUrl = address(config.customBaseUrl);
  if (config.shareCardEndpoint !== undefined) next.shareCardEndpoint = address(config.shareCardEndpoint);

  for (const [id, url] of Object.entries(baseUrls)) next.baseUrlByProvider[id] = address(url);
  for (const [id, key] of Object.entries(incomingKeys)) {
    if (id === 'llm') {
      if (!address(config.customBaseUrl)) throw new Error('Missing Custom endpoint');
    } else {
      // An exported override map omits providers using the official endpoint.
      // Its absent entries must never inherit a receiver's private overrides.
      if (!config.baseUrlByProvider || typeof config.baseUrlByProvider !== 'object' ||
          Array.isArray(config.baseUrlByProvider) || !config.corsEnabled ||
          typeof config.corsEnabled !== 'object' || Array.isArray(config.corsEnabled)) {
        throw new Error('Missing credential routing settings');
      }
      next.baseUrlByProvider[id] = hasOwn(baseUrls, id) ? address(baseUrls[id]) : '';
      if (hasOwn(rawRelayFlags, id) && !isBoolean(rawRelayFlags[id])) throw new Error('Invalid CORS setting');
      next.corsEnabled[id] = relayFlags[id] ?? false;
      if (next.corsEnabled[id] && config.corsProxy === undefined) throw new Error('Missing CORS proxy');
    }
    next.apiKeys[id] = key;
  }

  const importedCharacters = characters(config.customCharacters);
  const mergedCharacters = new Map(current.customCharacters.map(c => [c.id, c]));
  for (const c of importedCharacters) mergedCharacters.set(c.id, c);
  next.customCharacters = [...mergedCharacters.values()];

  const routes = getAllAdapters().flatMap(({ id }) => {
    const before = resolveProvider({ ...current, defaultProvider: id });
    const after = resolveProvider({ ...next, defaultProvider: id });
    const changed = before?.adapter.baseUrl !== after?.adapter.baseUrl || before?.corsProxy !== after?.corsProxy;
    if (!after || (!changed && !hasOwn(incomingKeys, id) && id !== next.defaultProvider)) return [];
    return [{ id, endpoint: after.adapter.baseUrl, proxy: after.corsProxy, usesExistingKey: changed && !!after.apiKey && !hasOwn(incomingKeys, id) }];
  });
  return { next, importedCharacters, routes };
}

export async function decodeSettingsSync(value: unknown, password: string) {
  const { _encrypted, _protected, ...config } = record(value);
  const ciphertext = _protected ?? _encrypted;
  if (ciphertext === undefined) return { config, keys: {} };
  if (!isString(ciphertext) || !password) throw new Error('Missing settings password');
  const decrypted: unknown = JSON.parse(await decrypt(ciphertext, password));
  if (_protected !== undefined) {
    const { keys, corsProxy, corsEnabled, customBaseUrl, baseUrlByProvider, shareCardEndpoint } = record(decrypted);
    return {
      config: {
        ...config,
        corsProxy, corsEnabled, customBaseUrl, baseUrlByProvider, shareCardEndpoint,
      },
      keys: record(keys),
    };
  }
  return { config, keys: record(decrypted) };
}

export async function encodeSettingsSync(settings: SettingsState, password: string) {
  const { defaultProvider, defaultModel, language, theme, thinkingLevel, modelByProvider, thinkingByProvider,
    roundtableRounds, corsEnabled, customCharacters, apiKeys, corsProxy, customBaseUrl, baseUrlByProvider,
    shareCardEndpoint } = settings;
  const config = { defaultProvider, defaultModel, language, theme, thinkingLevel, modelByProvider,
    thinkingByProvider, roundtableRounds, customCharacters };
  const publicOverrides = Object.fromEntries(Object.entries(baseUrlByProvider).filter(([id, url]) => {
    const adapter = getAdapter(id);
    return url === '' || url === adapter?.baseUrl || adapter?.endpoints?.some(e => e.url === url);
  }));
  const publicRelay = corsProxy === '' || corsProxy === DEFAULT_CORS_PROXY;
  const publicConfig = {
    ...config, baseUrlByProvider: publicOverrides,
    ...(publicRelay && { corsProxy, corsEnabled }),
    ...(customBaseUrl === '' && { customBaseUrl }),
    ...(shareCardEndpoint === '' && { shareCardEndpoint }),
  };
  if (!password) return publicConfig;
  // Custom endpoint paths can contain credentials just as query strings can.
  const protectedConfig = { keys: apiKeys, corsProxy, corsEnabled, customBaseUrl, baseUrlByProvider, shareCardEndpoint };
  return { ...config, _protected: await encrypt(JSON.stringify(protectedConfig), password) };
}

export function hasPrivateSyncSettings(settings: SettingsState) {
  return Object.values(settings.apiKeys).some(key => key.trim()) ||
    !!settings.customBaseUrl || !!settings.shareCardEndpoint ||
    (!!settings.corsProxy && settings.corsProxy !== DEFAULT_CORS_PROXY) ||
    Object.values(settings.baseUrlByProvider).some(Boolean);
}
