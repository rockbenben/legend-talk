import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AutoComplete, Button, Drawer, Flex, Form, Input, Segmented, Select, Tag, Typography } from 'antd';
import { CheckCircleOutlined, LoadingOutlined, SettingOutlined } from '@ant-design/icons';
import { useSettingsStore } from '../stores/settings';
import { CUSTOM_ENDPOINTS, getAdapter, getAllAdapters, PROVIDER_GROUPS } from '../adapters/registry';
import { catalogWire, canDisableThinking, isBinaryThinkingModel, isCustomModel, selectableThinkingLevels, thinkingSelectValue } from '../adapters/thinking';
import type { ThinkingLevel } from '../types';
import { isOfficialUrl, isProviderConfigured, probeConnection, resolveProvider } from '../utils/prompt';
import { matchesModelQuery } from '../utils/modelSearch';
import { useShowCodingPlans } from '../hooks/useShowCodingPlans';
import { useLangPath } from '../hooks/useLangPath';
import { isRtlLang } from '../utils/lang';

interface QuickModelDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function QuickModelDrawer({ open, onClose }: QuickModelDrawerProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lp = useLangPath();
  const settings = useSettingsStore();
  const [showCodingPlans] = useShowCodingPlans();
  const adapters = getAllAdapters();

  const currentAdapter = getAdapter(settings.defaultProvider);
  const configured = isProviderConfigured(settings);
  const apiKey = settings.apiKeys[settings.defaultProvider] || '';
  const baseUrl = settings.baseUrlByProvider[settings.defaultProvider] || '';
  const officialEndpoint = currentAdapter && isOfficialUrl(currentAdapter, baseUrl);
  const customDocs = CUSTOM_ENDPOINTS.find((ep) => ep.url === settings.customBaseUrl.trim().replace(/\/+$/, ''))?.docs;
  const docs = settings.defaultProvider === 'llm' ? customDocs : officialEndpoint ? currentAdapter?.docsUrl : undefined;
  const apiKeyUrl = officialEndpoint ? currentAdapter?.apiKeyUrl : undefined;
  const defaultModel = currentAdapter?.defaultModel ?? currentAdapter?.models[0]?.id;
  const knownModelIds = new Set((currentAdapter?.models ?? []).map((m) => m.id));

  const thinkingSupported = Boolean(catalogWire(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]));
  const thinkingIsCustom = isCustomModel(settings.defaultProvider, settings.defaultModel);
  const thinkingCanDisable = canDisableThinking(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  const thinkingLevels = selectableThinkingLevels(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  const thinkingBinary = isBinaryThinkingModel(settings.defaultProvider, settings.defaultModel, settings.baseUrlByProvider[settings.defaultProvider]);
  const thinkingLevelValue = thinkingSelectValue(settings.defaultProvider, settings.defaultModel, settings.thinkingLevel, settings.baseUrlByProvider[settings.defaultProvider]);

  const [connectionResult, setConnectionResult] = useState<{ kind: 'success' | 'error'; detail?: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const probeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setConnectionResult(null);
    setTesting(false);
    return () => {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
    };
  }, [
    open,
    settings.defaultProvider,
    settings.defaultModel,
    settings.thinkingLevel,
    settings.customBaseUrl,
    settings.corsProxy,
    settings.corsEnabled[settings.defaultProvider],
    apiKey,
    baseUrl,
  ]);

  const handleTestConnection = async () => {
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
    <Drawer
      open={open}
      onClose={onClose}
      placement={isRtlLang(i18n.language) ? 'left' : 'right'}
      size="min(92vw, 440px)"
      className="lt-quick-drawer"
      title={<span className="display-serif lt-title" style={{ fontSize: 20 }}>{t('settings.quickSetup')}</span>}
      footer={
        <Flex justify="space-between" align="center" gap={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('settings.changesSaved')}
          </Typography.Text>
          <Button
            type="link"
            icon={<SettingOutlined />}
            onClick={() => {
              onClose();
              navigate(lp('/settings'));
            }}
          >
            {t('settings.allSettings')}
          </Button>
        </Flex>
      }
    >
      <Form layout="vertical" className="lt-settings-form">
        <Form.Item
          label={(
            <Flex wrap align="baseline" gap={8}>
              <span>{t('settings.provider')}</span>
              {docs && <Typography.Link underline href={docs} target="_blank" rel="noreferrer">{t('settings.docs')}</Typography.Link>}
            </Flex>
          )}
        >
          <Select
            aria-label={t('settings.provider')}
            value={settings.defaultProvider}
            onChange={(v) => settings.setDefaultProvider(v)}
            options={providerOptions}
            showSearch={{ optionFilterProp: ['label', 'value'] }}
          />
        </Form.Item>

        <Form.Item label={t('settings.defaultModel')}>
          <AutoComplete
            aria-label={t('settings.defaultModel')}
            style={{ width: '100%' }}
            value={settings.defaultModel}
            onChange={(v) => settings.setDefaultModel(v ?? '')}
            options={(currentAdapter?.models || []).map((m) => ({ value: m.id, label: m.name }))}
            allowClear
            placeholder={defaultModel || t('settings.customModel')}
            showSearch={{ filterOption: (input, option) => matchesModelQuery(knownModelIds, input, option ?? {}) }}
            defaultActiveFirstOption={false}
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
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>{value}</Typography.Text>
                  )}
                </div>
              );
            }}
          >
            <Input spellCheck={false} />
          </AutoComplete>
        </Form.Item>

        {settings.defaultProvider === 'llm' && (
          <Form.Item label="API Base URL" extra={t('settings.customBaseUrlHint')}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8, alignItems: 'center' }}>
              {CUSTOM_ENDPOINTS.map((ep) => (
                <Tag.CheckableTag
                  key={ep.url}
                  checked={settings.customBaseUrl === ep.url}
                  onChange={() => settings.setCustomBaseUrl(ep.url)}
                  className="lt-chip"
                >
                  {ep.label}
                </Tag.CheckableTag>
              ))}
            </div>
            <Input
              aria-label="API Base URL"
              value={settings.customBaseUrl}
              onChange={(e) => settings.setCustomBaseUrl(e.target.value)}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
            />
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

        {thinkingSupported && (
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
        )}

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
      </Form>
    </Drawer>
  );
}
