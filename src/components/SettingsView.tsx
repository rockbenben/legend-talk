import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Form, Input, Select, AutoComplete, Button, Switch, App, Typography, Space, Flex, Tag, Segmented } from 'antd';

const { CheckableTag } = Tag;
import { ArrowLeftOutlined, EditOutlined, DeleteOutlined, PlusOutlined, ImportOutlined, ExportOutlined, ShareAltOutlined, ApiOutlined, SettingOutlined, UsergroupAddOutlined, DatabaseOutlined, DownOutlined, CheckCircleOutlined, LoadingOutlined } from '@ant-design/icons';
import { useSettingsStore } from '../stores/settings';
import { getAllAdapters, getAdapter, PROVIDER_GROUPS, CUSTOM_ENDPOINTS } from '../adapters/registry';
import { catalogWire, canDisableThinking, isBinaryThinkingModel, isCustomModel, thinkingSelectValue, selectableThinkingLevels } from '../adapters/thinking';
import type { ThinkingLevel } from '../types';
import { resolveProvider, probeConnection, proxyWouldServe, isProviderConfigured } from '../utils/prompt';
import { catalogEndpointResources } from '../adapters/endpoints';
import { getStorageUsage } from '../utils/storage';
import { downloadFile } from '../utils/export';
import { safeHttpUrl } from '../utils/url';
import { matchesModelQuery } from '../utils/modelSearch';
import { compressToBase64, decompressFromBase64 } from '../utils/compress';
import { decodeSettingsSync, encodeSettingsSync, hasPrivateSyncSettings, prepareSettingsImport } from '../utils/settingsSync';
import { useConversationStore } from '../stores/conversations';
import { clearAllStorage } from '../utils/persistStorage';
import { resolveSupported } from '../i18n';
import { useLangPath } from '../hooks/useLangPath';
import { useShowCodingPlans } from '../hooks/useShowCodingPlans';
import { CharacterEditor } from './CharacterEditor';
import { Avatar } from './Avatar';
import { presetCharacters } from '../characters/presets';
import { clearNameCache } from '../hooks/useRoundtable';
import type { CustomCharacter } from '../stores/settings';

const { Text, Paragraph } = Typography;

const LANG_DISPLAY: Record<string, string> = {
  en: 'English', zh: '中文', 'zh-Hant': '繁體中文', ja: '日本語', ko: '한국어',
  es: 'Español', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano',
  ru: 'Русский', ar: 'العربية', tr: 'Türkçe', hi: 'हिन्दी', id: 'Indonesia',
  vi: 'Tiếng Việt', th: 'ไทย', bn: 'বাংলা',
};

export function SettingsView() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lp = useLangPath();
  const { modal, message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') || 'connection';
  const activeTab = ['connection', 'general', 'characters', 'data'].includes(tab) ? tab : 'connection';
  const settings = useSettingsStore();
  const conversations = useConversationStore((s) => s.conversations);
  const importConversations = useConversationStore((s) => s.importConversations);
  const adapters = getAllAdapters();
  // 订阅套餐端点（火山方舟 Coding Plan / 阿里百炼 Token Plan）默认藏起来：
  // 官方称仅限 AI 编程工具交互式使用，允许范围之外调用可能被判滥用封停。
  // 用户显式打开这个高级开关才放出 —— 但已经选了
  // 它们的存档不能被藏没（下面过滤时当前选中项永远保留，否则 Select 显示裸 id）。
  const [showCodingPlans, setShowCodingPlans] = useShowCodingPlans();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0;
  }, [activeTab]);

  const currentAdapter = getAdapter(settings.defaultProvider);
  // 当前【这个型号】有没有「关闭思考」这一档 —— 没有的话最低档仍在推理、仍在计费。
  // 逐 SKU 判：同一家里可以两种能力都有（openai 的 luna 收 none、astra 只到 low）。
  const thinkingIsCustom = isCustomModel(settings.defaultProvider, settings.defaultModel);
  const thinkingCanDisable = canDisableThinking(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  // 该型号真有的档（目录逐型号下发）+ 存值的钳位 —— 显示的必须等于线上真发的那一档。
  const thinkingLevels = selectableThinkingLevels(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  // 二元型号（线上三档同一份 body）只给一个「开」—— 摆低/中/高是骗人
  const thinkingBinary = isBinaryThinkingModel(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  const thinkingLevelValue = thinkingSelectValue(settings.defaultProvider, settings.defaultModel, settings.thinkingLevel, settings.baseUrlByProvider[settings.defaultProvider]);
  // 当前服务商的全部 SKU —— 模型框的 filterOption 用它判「输入是不是已选中的型号」
  const knownModelIds = new Set((currentAdapter?.models ?? []).map((m) => m.id));
  // 能换地址的适配器 —— 现在【每一家】都能（claude / gemini 两个原生适配器也
  // 各自实现了 withBaseUrl）。判据从"是不是 OpenAI 兼容类"改成"有没有这个能力"，
  // 免得再有新适配器时又漏一家。llm 除外：它的地址走 customBaseUrl 那一栏。
  const swappable = currentAdapter?.withBaseUrl && currentAdapter.id !== 'llm' ? currentAdapter : null;

  /**
   * 这一跳中转当前【转不转得了】。转不了时 resolveProvider 会静默退回直连 ——
   * 那是对的（内置中转够不着自建网关，把带 ?token= 的地址交给第三方也是泄露），
   * 但不能让开关继续显示为开：用户很可能正是因为请求失败才来拨它的，拨完什么
   * 都没变，界面上却看不出这一档根本没参与。所以这里把它显示成关且不可拨，
   * 旁边写清原因。
   */
  const relayInert = !!currentAdapter && !proxyWouldServe(currentAdapter, settings.baseUrlByProvider[settings.defaultProvider], settings.corsProxy);

  const importedRef = useRef(false);
  useEffect(() => {
    const configParam = searchParams.get('config');
    if (!configParam || importedRef.current) return;
    importedRef.current = true;
    setSearchParams({}, { replace: true });
    (async () => {
      try {
        const parsed = JSON.parse(await decompressFromBase64(configParam));
        const password = parsed?._encrypted !== undefined || parsed?._protected !== undefined
          ? window.prompt(t('chat.enterDecryptPassword'))
          : '';
        if (password === null) return;
        const { config, keys } = await decodeSettingsSync(parsed, password);
        const previous = useSettingsStore.getState();
        const { next, importedCharacters, routes } = prepareSettingsImport(config, keys, previous);
        const summary = [
          next.defaultProvider,
          next.defaultModel,
          ...routes.map(({ id, endpoint, proxy, usesExistingKey }) => {
            const relay = proxy ? ` → ${proxy}` : '';
            return `${id}: ${endpoint ?? ''}${relay}${usesExistingKey ? ' (existing API key)' : ''}`;
          }),
          next.corsProxy !== previous.corsProxy && `CORS proxy: ${next.corsProxy || '(default)'}`,
          next.customBaseUrl !== previous.customBaseUrl && `Custom base URL: ${next.customBaseUrl || '—'}`,
          next.shareCardEndpoint !== previous.shareCardEndpoint && `Share card endpoint: ${next.shareCardEndpoint || '—'}`,
          importedCharacters.length > 0 && `${importedCharacters.length} custom characters`,
        ].filter(Boolean).join('\n');
        modal.confirm({
          title: t('chat.settingsImported'),
          content: <pre style={{ fontSize: 13, whiteSpace: 'pre-wrap', margin: 0 }}>{summary}</pre>,
          onOk: () => {
            if (useSettingsStore.getState() !== previous) {
              message.error(t('chat.importError'));
              return;
            }
            for (const character of importedCharacters) {
              const existing = presetCharacters.find(p => p.id === character.id);
              if (existing) Object.assign(existing, character);
              else presetCharacters.push(character);
              for (const lng of Object.keys(i18n.store.data)) {
                i18n.addResourceBundle(lng, 'translation', {
                  characters: { [character.id]: { name: character.displayName, era: character.era || i18n.t('common.unknown', { lng }), questions: [] } },
                }, true, true);
              }
            }
            if (importedCharacters.length) clearNameCache();
            useSettingsStore.setState(next);
            message.success(t('chat.settingsImported'));
            const importedLanguage = resolveSupported(next.language);
            const supported = i18n.options.supportedLngs || [];
            const languageChanged = previous.language !== next.language && importedLanguage !== 'cimode' && supported.includes(importedLanguage);
            navigate(languageChanged ? '/' + importedLanguage + '/chat' : lp('/chat'));
          },
        });
      } catch {
        message.error(t('chat.importError'));
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleShareSettings = async () => {
    const password = hasPrivateSyncSettings(settings) ? window.prompt(t('chat.enterEncryptPassword')) : '';
    if (password === null) return;
    try {
      const config = await encodeSettingsSync(settings, password);
      const base64 = await compressToBase64(JSON.stringify(config));
      const url = `${window.location.origin}${window.location.pathname}#${lp('/settings')}?config=${base64}`;
      await navigator.clipboard.writeText(url);
      message.success(t('chat.linkCopied'));
    } catch {
      message.error(t('chat.exportError'));
    }
  };

  const handleExportAll = () => {
    const data = JSON.stringify(conversations, null, 2);
    downloadFile(data, `legend-talk-conversations-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        const ok = importConversations(parsed);
        message.success(t('chat.importedCount', { count: ok }));
      } else {
        message.error(t('chat.importError'));
      }
    } catch {
      message.error(t('chat.importError'));
    }
    e.target.value = '';
  };

  // Model/thinking restore lives in the store action (per-provider memory).
  const handleProviderChange = (v: string) => settings.setDefaultProvider(v);

  const [connectionResult, setConnectionResult] = useState<{ kind: 'success' | 'error'; detail?: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const probeAbortRef = useRef<AbortController | null>(null);
  const configured = isProviderConfigured(settings);
  const apiKey = settings.apiKeys[settings.defaultProvider] || '';
  const baseUrl = settings.baseUrlByProvider[settings.defaultProvider] || '';
  const resources = catalogEndpointResources(settings.defaultProvider, baseUrl);
  const customDocs = CUSTOM_ENDPOINTS.find((ep) => ep.url === settings.customBaseUrl.trim().replace(/\/+$/, ''))?.docs;
  const docs = settings.defaultProvider === 'llm' ? customDocs : resources?.docs;
  const apiKeyUrl = resources?.apiKeyUrl;
  const defaultModel = currentAdapter?.defaultModel ?? currentAdapter?.models[0]?.id;
  const corsEnabled = !!settings.corsEnabled[settings.defaultProvider] && !relayInert;
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(baseUrl) || corsEnabled);

  useEffect(() => {
    setConnectionResult(null);
    setTesting(false);
    return () => {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
    };
  }, [settings.defaultProvider, settings.defaultModel, settings.thinkingLevel, settings.customBaseUrl, settings.corsProxy, apiKey, baseUrl, corsEnabled]);

  const handleTestConnection = async () => {
    // resolveProvider applies the same custom-URL and CORS-proxy resolution the
    // chat path uses, so the test exercises the real request shape.
    if (probeAbortRef.current) return;
    const provider = resolveProvider();
    if (!provider) return;
    const controller = new AbortController();
    probeAbortRef.current = controller;
    setConnectionResult(null);
    setTesting(true);
    try {
      await probeConnection(provider, undefined, controller.signal);
      if (!controller.signal.aborted) setConnectionResult({ kind: 'success' });
    } catch (e) {
      if (!controller.signal.aborted) {
        setConnectionResult({ kind: 'error', detail: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      if (probeAbortRef.current === controller) {
        probeAbortRef.current = null;
        setTesting(false);
      }
    }
  };

  const providerOptions = PROVIDER_GROUPS.flatMap((g) => {
    const inGroup = adapters.filter(
      (a) => (a.group || 'custom') === g.id
        && (showCodingPlans || a.id === settings.defaultProvider || !a.hidden),
    );
    if (inGroup.length === 0) return [];
    return [{
      label: t(g.labelKey),
      title: t(g.labelKey),
      options: inGroup.map((a) => ({ value: a.id, label: a.name })),
    }];
  });

  const providerPanel = (
    <section className="lt-settings-panel" aria-labelledby="settings-connection">
      <h2 id="settings-connection">{t('settings.connection')}</h2>
      <Form layout="vertical" className="lt-settings-form">
        <div className="lt-settings-fields">
          <Form.Item label={(
            <Flex wrap align="baseline" gap={8}>
              <span>{t('settings.provider')}</span>
              {docs && <Typography.Link underline href={docs} target="_blank" rel="noreferrer">{t('settings.docs')}</Typography.Link>}
            </Flex>
          )}>
            <Select
              aria-label={t('settings.provider')}
              value={settings.defaultProvider}
              onChange={handleProviderChange}
              options={providerOptions}
              showSearch={{ optionFilterProp: ['label', 'value'] }}
            />
          </Form.Item>
          <Form.Item
            label={t('settings.defaultModel')}
          >
            <AutoComplete
              aria-label={t('settings.defaultModel')}
              style={{ width: '100%' }}
              value={settings.defaultModel}
              onChange={(v) => settings.setDefaultModel(v ?? '')}
              options={(currentAdapter?.models || []).map((m) => ({ value: m.id, label: m.name }))}
              allowClear
              // An empty field is not "no model" — resolveProvider falls back to
              // the provider default. Show that, so the placeholder names
              // what a blank field will actually send.
              placeholder={defaultModel || t('settings.customModel')}
              // 搜索匹配模型名(label)或 SKU(value)。
              // ⚠ 「输入恰好是某个已知 SKU 时显示全部」这一条要问的是【输入】,
              // 不是【当前这个选项】—— 曾经写成 `value === q` 逐条判,结果只有
              // 自己那一条通过,而 antd 在唯一选项与输入完全相同时不弹下拉:
              // 选好模型之后再点开【什么都不出来】,9 个型号的服务商看起来只有一个。
              showSearch={{ filterOption: (input, option) => matchesModelQuery(knownModelIds, input, option ?? {}) }}
              defaultActiveFirstOption={false}
              // 双行渲染:上行友好名,下行灰色小字 SKU —— 弥合下拉显示("Claude
              // Sonnet 4.6")与落入输入框的值("claude-sonnet-4-6")之间的视觉差。
              // 留空时实际会发的那个型号标上 default，与 placeholder 说的是同一件事。
              optionRender={(option) => {
                const value = String(option.value ?? '');
                const label = String(option.label ?? value);
                const isDefault = value === defaultModel;
                return (
                  <div style={{ paddingBlock: 2, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    <Flex wrap align="center" gap={6}>
                      <span style={{ fontWeight: isDefault ? 600 : 500 }}>{label}</span>
                      {isDefault && <Tag style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>default</Tag>}
                    </Flex>
                    {label !== value && (
                      <Text type="secondary" style={{ fontSize: 12 }}>{value}</Text>
                    )}
                  </div>
                );
              }}
            >
              <Input spellCheck={false} />
            </AutoComplete>
          </Form.Item>
        </div>
        {settings.defaultProvider === 'llm' && (
          <Form.Item label="API Base URL" extra={t('settings.customBaseUrlHint')}>
            {/* 起步地址建议（Ollama / LM Studio / LiteLLM / Together / Fireworks…）。
                点一下填进输入框，用户仍可随便改 —— 它们不是同一服务的区域变体，
                所以不走上面 swappable 那套「选中即锁定」的端点逻辑。
                选中的那条把它自己的文档摆出来：每条背后是一个独立产品，用户得
                先照着它的说明把服务跑起来、把地址和模型名弄对。 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8, alignItems: 'center' }}>
              {CUSTOM_ENDPOINTS.map((ep) => (
                <CheckableTag
                  key={ep.url}
                  checked={settings.customBaseUrl === ep.url}
                  onChange={() => settings.setCustomBaseUrl(ep.url)}
                  className="lt-chip"
                >
                  {ep.label}
                </CheckableTag>
              ))}
            </div>
            <Input aria-label="API Base URL" value={settings.customBaseUrl} onChange={(e) => settings.setCustomBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false} />
          </Form.Item>
        )}
        <Form.Item
          label={(
            <Flex wrap align="baseline" gap={8}>
              <span>API Key</span>
              {apiKeyUrl && <Typography.Link underline href={apiKeyUrl} target="_blank" rel="noreferrer">{t('settings.getKey')}</Typography.Link>}
            </Flex>
          )}
        >
          <Input.Password
            aria-label="API Key"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => settings.setApiKey(settings.defaultProvider, e.target.value)}
            placeholder={t('settings.apiKeyPlaceholder', { provider: currentAdapter?.name || '' })}
          />
        </Form.Item>
        {Boolean(catalogWire(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider])) && (() => {
          const thinkingOptions = [
            ...(thinkingIsCustom ? [{ value: 'auto', label: t('settings.thinkingAuto') }] : []),
            { value: 'off', label: thinkingCanDisable ? t('settings.thinkingOff') : t('settings.thinkingMin') },
            ...(thinkingBinary
              ? [{ value: 'on', label: t('settings.thinkingOn') }]
              : thinkingLevels.map((l) => ({
                  value: l,
                  label: l === 'low' ? t('settings.thinkingLow') : l === 'medium' ? t('settings.thinkingMedium') : t('settings.thinkingHigh'),
                }))),
          ];
          return (
            <Form.Item
              label={t('settings.thinkingLevel')}
              extra={thinkingLevelValue === 'auto' ? t('settings.thinkingLevelHintAuto') : thinkingCanDisable ? t('settings.thinkingLevelHint') : t('settings.thinkingLevelHintNoOff')}
            >
              {thinkingOptions.length <= 4 ? (
                <Segmented
                  block
                  aria-label={t('settings.thinkingLevel')}
                  value={thinkingLevelValue}
                  onChange={(v) => settings.setThinkingLevel((v === 'on' ? 'medium' : v) as ThinkingLevel)}
                  options={thinkingOptions}
                />
              ) : (
                <Select
                  aria-label={t('settings.thinkingLevel')}
                  value={thinkingLevelValue}
                  onChange={(v) => settings.setThinkingLevel((v === 'on' ? 'medium' : v) as ThinkingLevel)}
                  options={thinkingOptions}
                />
              )}
            </Form.Item>
          );
        })()}
        <div className="lt-connection-check">
          <div className="lt-connection-result" role="status">
            {testing ? <><LoadingOutlined /> {t('settings.testingConnection')}</> : connectionResult ? (
              <>
                <p data-result={connectionResult.kind}>
                  {connectionResult.kind === 'success' && <CheckCircleOutlined />}
                  {t(connectionResult.kind === 'success' ? 'settings.connectionOk' : 'settings.connectionFailed')}
                </p>
                {connectionResult.detail && <p className="lt-connection-detail">{connectionResult.detail}</p>}
              </>
            ) : !configured ? t(settings.defaultProvider === 'llm' ? 'settings.customBaseUrlHint' : 'settings.testConnectionHint') : null}
          </div>
          {testing ? (
            <Button danger onClick={() => probeAbortRef.current?.abort()}>{t('chat.stop')}</Button>
          ) : (
            <Button className="lt-main-action" type="primary" disabled={!configured} onClick={handleTestConnection}>
              {t('settings.testConnection')}
            </Button>
          )}
        </div>
        <details
          className="lt-settings-advanced"
          open={advancedOpen}
          onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
        >
          <summary><DownOutlined /> {t('settings.advancedConnection')}</summary>
          <div className="lt-settings-advanced-body">
            {swappable && (
              <Form.Item label={t('settings.endpoint')} extra={t('settings.endpointHint')}>
                {(swappable.endpoints?.length ?? 0) > 1 && (
                  <Flex wrap gap={6} style={{ marginBottom: 8 }}>
                    {swappable.endpoints!.map((ep) => (
                      <CheckableTag
                        key={ep.url}
                        checked={(baseUrl || swappable.baseUrl) === ep.url}
                        onChange={() => settings.setProviderBaseUrl(
                          settings.defaultProvider,
                          ep.url === swappable.baseUrl ? '' : ep.url,
                        )}
                        className="lt-chip"
                      >
                        {ep.label}
                      </CheckableTag>
                    ))}
                  </Flex>
                )}
                <Input
                  aria-label={t('settings.endpoint')}
                  value={baseUrl}
                  onChange={(e) => settings.setProviderBaseUrl(settings.defaultProvider, e.target.value)}
                  placeholder={swappable.baseUrl}
                  spellCheck={false}
                />
              </Form.Item>
            )}
            {settings.defaultProvider !== 'llm' && (
              <div style={{ marginBottom: 24 }}>
                <Flex justify="space-between" align="center" gap={16} style={{ marginBottom: 4 }}>
                  {/* 名字与【本仓的 README 与 worker 源码】一致 —— 那是用户被指过去
                      读隐私说明的地方（README 的 `## CORS proxy` 一节，链接锚点就是
                      #cors-proxy）。界面若改叫别的，用户按标签去文档里搜就搜不到。
                      ⚠ 不要照搬上游的「中转 API」：那台是【逐 provider 声明路由的
                      通用中转】，它存在的理由不止 CORS（DeepSeek 那种按 origin 拦的
                      403 也靠它），所以叫通名合适。本仓这台【只为 CORS 而存在】——
                      worker 头一行写的就是"浏览器直连拿不到 CORS 头的服务商"。两个
                      不同的东西不该共用一个名字。
                      CORS 留在标签里，403 之类的症状与"key 会经过它"的披露放说明。 */}
                  <Text strong style={{ fontSize: 14 }}>{t('settings.corsProxy')}</Text>
                  <Switch
                    aria-label={t('settings.corsProxy')}
                    checked={corsEnabled}
                    disabled={relayInert}
                    onChange={(v) => settings.setCorsEnabled(settings.defaultProvider, v)}
                  />
                </Flex>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
                  {relayInert ? t('settings.corsProxyInert') : t('settings.corsProxyHint')}
                </Text>
                {corsEnabled && (
                  <Form.Item
                    // 漏写 https:// 是这一栏最常见的错法，而它【不会报错】：
                    // 拼出来的 `cors.example.dev/https://…` 是个相对地址，浏览器
                    // 按本站域名解析，请求 404 在自己站上，任何报错都不指向"少了协议头"。
                    // 留空【不算错】—— 那是「用内置的公共中转」。
                    validateStatus={settings.corsProxy.trim() && !safeHttpUrl(settings.corsProxy) ? 'error' : undefined}
                    help={settings.corsProxy.trim() && !safeHttpUrl(settings.corsProxy) ? t('settings.corsProxyInvalid') : undefined}
                    style={{ marginBottom: 0 }}
                  >
                    <Input
                      aria-label={t('settings.corsProxy')}
                      value={settings.corsProxy}
                      onChange={(e) => settings.setCorsProxy(e.target.value)}
                      placeholder="https://cors.api2026.workers.dev"
                      spellCheck={false}
                    />
                  </Form.Item>
                )}
              </div>
            )}
            <div className="lt-settings-switch-row">
              <div>
                <Text strong>{t('settings.showCodingPlans')}</Text>
                <p>{t('settings.showCodingPlansHelp')}</p>
              </div>
              <Switch size="small" aria-label={t('settings.showCodingPlans')} checked={showCodingPlans} onChange={setShowCodingPlans} />
            </div>
          </div>
        </details>
      </Form>
    </section>
  );

  const generalPanel = (
    <section className="lt-settings-panel" aria-labelledby="settings-general">
      <h2 id="settings-general">{t('settings.general')}</h2>
      <Form layout="vertical">
        <div className="lt-settings-fields">
          <Form.Item label={t('settings.language')}>
            <Select
              aria-label={t('settings.language')}
              value={i18n.language}
              onChange={(lng) => {
                navigate(`/${lng}/settings?tab=general`, { replace: true });
              }}
              options={((i18n.options.supportedLngs || []) as string[]).filter((l) => l !== 'cimode').map((lng) => ({ value: lng, label: LANG_DISPLAY[lng] || lng }))}
            />
          </Form.Item>
          <Form.Item label={t('settings.theme')}>
            <Segmented
              block
              aria-label={t('settings.theme')}
              value={settings.theme}
              onChange={(v) => settings.setTheme(v as 'light' | 'dark')}
              options={[
                { value: 'light', label: t('settings.themeLight') },
                { value: 'dark', label: t('settings.themeDark') },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item
          label={
            <Space>
              <span>{t('settings.shareCardEndpoint')}</span>
              <a href="https://github.com/rockbenben/json2card" target="_blank" rel="noopener noreferrer">json2card ↗</a>
            </Space>
          }
          extra={t('settings.shareCardEndpointHint')}
        >
          <Input aria-label={t('settings.shareCardEndpoint')} value={settings.shareCardEndpoint} onChange={(e) => settings.setShareCardEndpoint(e.target.value)} placeholder="http://localhost:3000" />
        </Form.Item>
      </Form>
    </section>
  );

  const dataPanel = (
    <section className="lt-settings-panel" aria-labelledby="settings-data">
      <h2 id="settings-data">{t('settings.dataManagement')}</h2>
      <div className="lt-settings-data-row">
        <div>
          <h3>{t('settings.conversations')}</h3>
          <p>{getStorageUsage()}</p>
        </div>
        <Space wrap>
          <Button icon={<ExportOutlined />} onClick={handleExportAll}>{t('settings.exportAll')}</Button>
          <Button icon={<ImportOutlined />} onClick={() => fileInputRef.current?.click()}>{t('chat.importConversations')}</Button>
        </Space>
        <input ref={fileInputRef} type="file" accept=".json" onChange={handleImport} hidden />
      </div>
      <div className="lt-settings-data-row">
        <div>
          <h3>{t('settings.settingsSync')}</h3>
          <p>{t('settings.settingsSyncHint')}</p>
        </div>
        <Button icon={<ShareAltOutlined />} onClick={handleShareSettings}>{t('chat.shareSettings')}</Button>
      </div>
      <div className="lt-settings-data-row">
        <Button danger icon={<DeleteOutlined />} onClick={() => {
          modal.confirm({
            title: t('settings.clearData'),
            okText: t('settings.clearData'),
            okButtonProps: { danger: true },
            onOk: async () => {
              useConversationStore.setState({ conversations: [] });
              await clearAllStorage();
              window.location.reload();
            },
          });
        }}>
          {t('settings.clearData')}
        </Button>
      </div>
    </section>
  );

  const sections = [
    { key: 'connection', icon: <ApiOutlined />, label: t('settings.connection'), panel: providerPanel },
    { key: 'general', icon: <SettingOutlined />, label: t('settings.general'), panel: generalPanel },
    { key: 'characters', icon: <UsergroupAddOutlined />, label: t('settings.customCharacters'), panel: <CustomCharactersSection /> },
    { key: 'data', icon: <DatabaseOutlined />, label: t('settings.dataManagement'), panel: dataPanel },
  ];

  return (
    <div className="lt-settings-scroll" ref={pageRef}>
      <div className="lt-settings-page">
        <header className="lt-settings-heading">
          <Button type="text" icon={<ArrowLeftOutlined className="rtl:-scale-x-100" />}
            aria-label={t('common.goHome')} title={t('common.goHome')}
            onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate(lp('/chat'))} />
          <h1>{t('settings.title')}</h1>
          <span>{t('settings.changesSaved')}</span>
        </header>
        <div className="lt-settings-layout">
          <nav className="lt-settings-index" aria-label={t('settings.title')}>
            {sections.map((section) => (
              <Link
                key={section.key}
                replace
                to={{ search: section.key === 'connection' ? '' : `?tab=${section.key}` }}
                aria-current={activeTab === section.key ? 'page' : undefined}
              >
                {section.icon}
                <span>{section.label}</span>
              </Link>
            ))}
          </nav>
          {sections.find((section) => section.key === activeTab)?.panel}
        </div>
      </div>
    </div>
  );
}

const COLLAPSE_THRESHOLD = 3;

function CustomCharactersSection() {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const customCharacters = useSettingsStore((s) => s.customCharacters);
  const deleteCustomCharacter = useSettingsStore((s) => s.deleteCustomCharacter);
  const [showEditor, setShowEditor] = useState(false);
  const [editingChar, setEditingChar] = useState<CustomCharacter | undefined>();
  const [expanded, setExpanded] = useState(false);

  const handleDelete = (id: string) => {
    deleteCustomCharacter(id);
    const idx = presetCharacters.findIndex((c) => c.id === id);
    if (idx !== -1) presetCharacters.splice(idx, 1);
  };

  const visible = expanded || customCharacters.length <= COLLAPSE_THRESHOLD
    ? customCharacters
    : customCharacters.slice(0, COLLAPSE_THRESHOLD);

  return (
    <section className="lt-settings-panel" aria-labelledby="settings-characters">
      <div className="lt-settings-section-heading">
        <h2 id="settings-characters">{t('settings.customCharacters')}</h2>
        <Button className="lt-add" icon={<PlusOutlined />} onClick={() => { setEditingChar(undefined); setShowEditor(true); }}>
          {t('chat.createCharacter')}
        </Button>
      </div>
      {customCharacters.length === 0 ? (
        <Paragraph className="lt-settings-empty" type="secondary">{t('settings.noCustomCharacters')}</Paragraph>
      ) : (
        <div>
          {visible.map((c) => (
            <div key={c.id} className="lt-settings-character">
              <Avatar emoji={c.avatar} color={c.color} size="sm" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text className="display-serif lt-title" ellipsis style={{ display: 'block' }}>{c.displayName}</Text>
                <Text type="secondary" ellipsis style={{ display: 'block', fontSize: 12 }}>{c.era || c.systemPrompt.slice(0, 60)}</Text>
              </div>
              <Button type="text" icon={<EditOutlined />} aria-label={`${t('chat.editCharacter')}: ${c.displayName}`} title={t('chat.editCharacter')} onClick={() => { setEditingChar(c); setShowEditor(true); }} />
              <Button type="text" danger icon={<DeleteOutlined />} aria-label={`${t('common.delete')}: ${c.displayName}`} title={t('common.delete')} onClick={() => {
                modal.confirm({
                  title: t('common.delete'),
                  content: c.displayName,
                  okText: t('common.delete'),
                  okButtonProps: { danger: true },
                  onOk: () => handleDelete(c.id),
                });
              }} />
            </div>
          ))}
          {customCharacters.length > COLLAPSE_THRESHOLD && (
            <Button type="link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} style={{ marginTop: 8 }}>
              {expanded ? t('common.collapse') : t('common.showAll', { count: customCharacters.length })}
            </Button>
          )}
        </div>
      )}
      {showEditor && <CharacterEditor character={editingChar} onClose={() => setShowEditor(false)} />}
    </section>
  );
}
