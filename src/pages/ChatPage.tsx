import { useLangPath } from '../hooks/useLangPath';
import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Input, Button, Alert, App, Drawer, Spin } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import {
  ArrowRightOutlined,
  SwapOutlined,
  CloseOutlined,
  LinkOutlined,
  PlusOutlined,
  ProfileOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { ConversationList } from '../components/ConversationList';
import { Avatar } from '../components/Avatar';
import { PanelTasksDialog } from '../components/PanelTasksDialog';
import { useConversationStore } from '../stores/conversations';
import { useSettingsStore } from '../stores/settings';
import { isProviderConfigured } from '../utils/prompt';
import { DOMAIN_CATEGORIES, presetCharacters } from '../characters/presets';
import { generateCharacter } from '../characters/generator';
import { ensureLanguageLoaded, resolveSupported } from '../i18n';
import { roundtableTemplates } from '../characters/templates';
import { WIDE_COLUMN } from '../utils/layout';
import { isRtlLang } from '../utils/lang';
import type { WorkspaceOutletContext } from '../components/Layout';
import type { Character, PanelTask } from '../types';

import { MAX_ROUNDTABLE_PARTICIPANTS as MAX_PARTICIPANTS } from '../utils/roundtable';
const ChatView = lazy(() => import('../components/ChatView').then((m) => ({ default: m.ChatView })));
const CharacterGrid = lazy(() => import('../components/CharacterGrid').then(m => ({ default: m.CharacterGrid })));
const STARTER_TEMPLATE_IDS = ['philosophy-debate', 'business-strategy', 'ai-tech', 'psychology-insights'] as const;

function resolveLineup(chars: string | null, category: string | null, translate: TFunction): string[] {
  if (!chars) {
    return presetCharacters.filter(c => category && c.domain.includes(category))
      .slice(0, MAX_PARTICIPANTS).map(c => c.id);
  }

  const ids = new Set<string>();
  for (const entry of chars.split(',')) {
    const name = entry.trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    const found = presetCharacters.find(c =>
      c.id === lower || translate(`characters.${c.id}.name`).toLowerCase() === lower,
    );
    if (found) {
      ids.add(found.id);
    } else {
      const custom = generateCharacter(name);
      if (!presetCharacters.some(c => c.id === custom.id)) {
        presetCharacters.push(custom);
        useSettingsStore.getState().saveCustomCharacter({ ...custom, displayName: name });
      }
      ids.add(custom.id);
    }
    if (ids.size === MAX_PARTICIPANTS) break;
  }
  return [...ids];
}

export function ChatPage() {
  const { id, lang } = useParams<{ id?: string; lang?: string }>();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lp = useLangPath();
  const outlet = useOutletContext<WorkspaceOutletContext | undefined>();
  const historyOpen = outlet?.historyOpen ?? false;
  const closeHistory = outlet?.closeHistory ?? (() => {});
  const openQuickModel = outlet?.openQuickModel;
  const { message } = App.useApp();
  const hasConversations = useConversationStore((s) => s.conversations.length > 0);
  const createConversation = useConversationStore((s) => s.createConversation);
  // ⚠ 判据只有一份（prompt.ts）—— 见 ChatView 同处的说明。
  const isConfigured = useSettingsStore(isProviderConfigured);
  const [searchParams] = useSearchParams();
  const { key: locationKey } = useLocation();
  const openedLineupKey = useRef<string | null>(null);

  const charsParam = searchParams.get('chars');
  const categoryParam = searchParams.get('category');
  const chatPath = lp('/chat');

  useEffect(() => {
    if (id || (!charsParam && !categoryParam)) return;
    if (lang && (lang === 'cimode' || !(i18n.options.supportedLngs || []).includes(lang))) return;
    const settings = useSettingsStore.persist;
    const history = useConversationStore.persist;
    let active = true;
    const openLineup = async () => {
      // Creating a conversation writes the whole history. An early write can
      // replace saved history while IndexedDB is still reading it.
      if (!settings.hasHydrated() || !history.hasHydrated()) return;
      const language = lang ?? resolveSupported(useSettingsStore.getState().language);
      await ensureLanguageLoaded(language);
      if (!active || openedLineupKey.current === locationKey) return;
      active = false;
      // Hydration or a language change can restart this effect before replace commits.
      // Claim this history entry before any store writes, not just for this effect.
      openedLineupKey.current = locationKey;
      const ids = resolveLineup(charsParam, categoryParam, i18n.getFixedT(language));
      if (ids.length) {
        const convId = createConversation(ids.length === 1 ? 'single' : 'roundtable', ids);
        navigate(`${chatPath}/${convId}`, { replace: true });
      }
    };
    const offSettings = settings.onFinishHydration(openLineup);
    const offHistory = history.onFinishHydration(openLineup);
    void openLineup();
    return () => {
      active = false;
      offSettings();
      offHistory();
    };
  }, [id, lang, locationKey, chatPath, charsParam, categoryParam, createConversation, navigate, i18n]);

  const activeId = useConversationStore((s) =>
    id && s.conversations.some((c) => c.id === id) ? id : undefined,
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [draftTasks, setDraftTasks] = useState<PanelTask[]>([]);
  const [editingTasks, setEditingTasks] = useState(false);
  const [topicInput, setTopicInput] = useState('');
  const [registryOpen, setRegistryOpen] = useState(false);
  const [registryRequest, setRegistryRequest] = useState({ category: 'all', key: 0 });
  const topicInputRef = useRef<TextAreaRef>(null);

  const openRegistry = (category = 'all') => {
    setRegistryRequest((request) => ({ category, key: request.key + 1 }));
    setRegistryOpen(true);
  };

  const clearLineup = () => {
    setSelectedIds([]);
    setDraftTasks([]);
    setEditingTasks(false);
  };

  const startRoundtable = (charIds: string[], { template, tasks }: {
    template?: { id: string; name: string };
    tasks?: PanelTask[];
  } = {}) => {
    const topic = topicInput.trim();
    const title = topic ? [...topic].slice(0, 29).join('') : template?.name;
    const convId = createConversation('roundtable', charIds, title, template?.id);
    if (tasks?.length) useConversationStore.getState().setPanelTasks(convId, tasks);
    clearLineup();
    setTopicInput('');
    setRegistryOpen(false);
    navigate(lp(`/chat/${convId}`), topic ? { state: { initialMessage: topic } } : undefined);
  };

  const handleComposerSubmit = () => {
    const topic = topicInput.trim();
    if (!topic && selectedIds.length === 0) return;

    if (selectedIds.length === 0) {
      const convId = createConversation('roundtable', [], topic, undefined, 'adaptive');
      setTopicInput('');
      navigate(lp(`/chat/${convId}`));
      return;
    }

    if (selectedIds.length === 1) {
      const convId = createConversation('single', selectedIds);
      clearLineup();
      setTopicInput('');
      navigate(lp(`/chat/${convId}`), topic ? { state: { initialMessage: topic } } : undefined);
      return;
    }

    startRoundtable(selectedIds, { tasks: draftTasks });
  };

  const handleStartChat = (character: Character) => {
    const exists = presetCharacters.find((c) => c.id === character.id);
    if (!exists) presetCharacters.push(character);
    const topic = topicInput.trim();
    setRegistryOpen(false);
    setTopicInput('');
    const convId = createConversation('single', [character.id]);
    navigate(lp(`/chat/${convId}`), topic ? { state: { initialMessage: topic } } : undefined);
  };

  const handleSelect = (character: Character) => {
    if (selectedIds.includes(character.id)) setDraftTasks(tasks => tasks.filter(task => task.id !== character.id));
    setSelectedIds((prev) =>
      prev.includes(character.id)
        ? prev.filter((cid) => cid !== character.id)
        : prev.length < MAX_PARTICIPANTS
          ? [...prev, character.id]
          : prev,
    );
  };

  const copyLineupLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#${lp('/chat')}?chars=${selectedIds.join(',')}`;
    try {
      await navigator.clipboard.writeText(url);
      message.success(t('chat.linkCopied'));
    } catch {
      message.error(t('chat.copyFailed'));
    }
  };

  const starterTopics = STARTER_TEMPLATE_IDS.map((tplId) => {
    const q = t(`templates.${tplId}.questions`, { returnObjects: true });
    return Array.isArray(q) && typeof q[0] === 'string' ? q[0] : null;
  }).filter((q): q is string => Boolean(q));

  const submitLabel =
    selectedIds.length === 1
      ? t('home.startChat')
      : selectedIds.length >= 2
        ? t('roundtable.start')
        : t('home.autoRoundtable');

  const previewChars = presetCharacters.slice(0, 5);

  return (
    <div className="lt-workspace">
      <ConversationList
        activeId={activeId}
        mobileOpen={historyOpen}
        onCloseMobile={closeHistory}
        defaultCollapsed={!hasConversations}
      />
      <div className="lt-workspace-content">
        {activeId ? (
          <Suspense fallback={null}>
            <ChatView conversationId={activeId} />
          </Suspense>
        ) : (
          <div className="lt-home-scroll">
            <div className="lt-home" style={WIDE_COLUMN}>
              <section className="lt-home-hero" aria-labelledby="home-title">
                <div className="lt-home-engraving" aria-hidden="true">
                  <img
                    src={`${import.meta.env.BASE_URL}roundtable-engraving.webp`}
                    width={840}
                    height={840}
                    fetchPriority="high"
                    alt=""
                  />
                </div>
                <div className="lt-home-intro">
                  <h1 id="home-title">{t('home.title')}</h1>
                  <p className="lt-home-subtitle">{t('home.subtitle')}</p>
                </div>

                <form
                  className="lt-salon-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleComposerSubmit();
                  }}
                >
                  <Input.TextArea
                    ref={topicInputRef}
                    id="roundtable-topic"
                    aria-label={t('home.topicLabel')}
                    variant="borderless"
                    autoSize={{ minRows: 2, maxRows: 5 }}
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    onPressEnter={(e) => {
                      if (e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                      e.preventDefault();
                      handleComposerSubmit();
                    }}
                    placeholder={t('home.topicPlaceholder')}
                  />
                  <div className="lt-salon-composer-bar">
                    <div className="lt-seat-bar">
                      {selectedIds.length === 0 ? (
                        <>
                          <span className="lt-auto-match-pill">
                            <ThunderboltOutlined />
                            <span>{t('home.autoMatch')}</span>
                          </span>
                          <Button
                            type="text"
                            size="small"
                            className="lt-pick-panelists-btn"
                            icon={<TeamOutlined />}
                            onClick={() => openRegistry('all')}
                          >
                            {t('home.pickPanelists')}
                          </Button>
                        </>
                      ) : (
                        <>
                          {selectedIds.map((cid) => {
                            const char = presetCharacters.find((c) => c.id === cid);
                            if (!char) return null;
                            const name = t(`characters.${cid}.name`);
                            return (
                              <button
                                type="button"
                                key={cid}
                                className="lt-seat-chip"
                                aria-label={`${t('roundtable.removeFromRoundtable')}: ${name}`}
                                title={`${t('roundtable.removeFromRoundtable')}: ${name}`}
                                onClick={() => handleSelect(char)}
                              >
                                <Avatar emoji={char.avatar} color={char.color} size="xs" />
                                <span>{name}</span>
                                <CloseOutlined className="lt-seat-chip-x" />
                              </button>
                            );
                          })}
                          <Button
                            type="dashed"
                            size="small"
                            className="lt-seat-add-btn"
                            icon={<PlusOutlined />}
                            onClick={() => openRegistry('all')}
                            aria-label={t('home.pickPanelists')}
                            title={t('home.pickPanelists')}
                          />
                          {selectedIds.length >= 2 && (
                            <Button type="text" size="small" icon={<ProfileOutlined />} aria-label={t('roundtable.panelTasks')}
                              onClick={() => setEditingTasks(true)}>
                              {t('roundtable.panelTasks')}
                            </Button>
                          )}
                          {selectedIds.length >= 2 && (
                            <Button
                              type="text"
                              size="small"
                              icon={<LinkOutlined />}
                              onClick={copyLineupLink}
                              aria-label={t('chat.copyLineupLink')}
                              title={t('chat.copyLineupLink')}
                            />
                          )}
                          <Button
                            type="text"
                            size="small"
                            icon={<CloseOutlined />}
                            onClick={clearLineup}
                            aria-label={t('common.clearSelection')}
                            title={t('common.clearSelection')}
                          />
                        </>
                      )}
                    </div>

                    <Button
                      className="lt-main-action lt-salon-submit"
                      type="primary"
                      htmlType="submit"
                      size="large"
                      disabled={!topicInput.trim() && selectedIds.length === 0}
                      icon={<ArrowRightOutlined className="rtl:-scale-x-100" />}
                      iconPlacement="end"
                    >
                      {submitLabel}
                    </Button>
                  </div>
                </form>

                {!isConfigured && (
                  <div className="lt-salon-note-wrap">
                    <Alert
                      className="lt-note"
                      type="warning"
                      showIcon
                      title={t('home.apiKeyBanner')}
                      action={
                        <Button
                          type="link"
                          size="small"
                          onClick={() => (openQuickModel ? openQuickModel() : navigate(lp('/settings')))}
                        >
                          {t('settings.quickSetup')}
                        </Button>
                      }
                    />
                  </div>
                )}

                {starterTopics.length > 0 && (
                  <div className="lt-starter-topics" role="group" aria-labelledby="starter-topics-label">
                    <span id="starter-topics-label" className="lt-starter-topics-label">{t('home.tryTopics')}</span>
                    <div className="lt-starter-topics-list">
                      {starterTopics.map((q) => (
                        <button
                          key={q}
                          type="button"
                          className="lt-topic-pill"
                          onClick={() => {
                            setTopicInput(q);
                            topicInputRef.current?.focus();
                          }}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="lt-home-section" aria-labelledby="templates-title">
                <div className="lt-home-section-heading">
                  <h2 id="templates-title">{t('home.templates')}</h2>
                  <div className="lt-home-section-actions">
                    <Button
                      type="text"
                      icon={<SwapOutlined />}
                      onClick={() => {
                        const pool = [...presetCharacters];
                        const charIds = Array.from({ length: 5 }, () =>
                          pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id,
                        );
                        startRoundtable(charIds);
                      }}
                    >
                      {t('home.randomRoundtable')}
                    </Button>
                    <Button type="link" onClick={() => openRegistry('all')}>
                      {t('home.browseAll', { count: presetCharacters.length })}
                    </Button>
                  </div>
                </div>
                <div className="lt-template-grid">
                  {roundtableTemplates.map((tpl) => {
                    const name = t(`templates.${tpl.id}.name`);
                    const namesPreview = tpl.characters
                      .map((cid) => t(`characters.${cid}.name`))
                      .join(' · ');
                    return (
                      <button
                        type="button"
                        className="lt-template"
                        key={tpl.id}
                        onClick={() => startRoundtable(tpl.characters, { template: { id: tpl.id, name } })}
                      >
                        <div className="lt-template-top">
                          <span className="lt-avatar-stack" aria-hidden="true">
                            {tpl.characters.slice(0, 5).map((cid) => {
                              const char = presetCharacters.find((c) => c.id === cid);
                              return char && <span key={cid}><Avatar emoji={char.avatar} color={char.color} size="xs" /></span>;
                            })}
                          </span>
                          <ArrowRightOutlined className="lt-template-arrow rtl:-scale-x-100" />
                        </div>
                        <span className="lt-template-name">{name}</span>
                        <span className="lt-template-description">{t(`templates.${tpl.id}.description`)}</span>
                        <span className="lt-template-cast">{namesPreview}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="lt-home-section" aria-labelledby="registry-title">
                <div className="lt-discovery-strip">
                  <div className="lt-discovery-head">
                    <div>
                      <h2 id="registry-title">{t('home.registry')}</h2>
                      <p className="lt-discovery-sub">{t('home.browseAll', { count: presetCharacters.length })}</p>
                    </div>
                    <div className="lt-discovery-cta">
                      <span className="lt-avatar-stack" aria-hidden="true">
                        {previewChars.map((char) => (
                          <span key={char.id}><Avatar emoji={char.avatar} color={char.color} size="xs" /></span>
                        ))}
                      </span>
                      <Button
                        type="primary"
                        className="lt-main-action"
                        icon={<ArrowRightOutlined className="rtl:-scale-x-100" />}
                        iconPlacement="end"
                        onClick={() => openRegistry('all')}
                      >
                        {t('home.pickPanelists')}
                      </Button>
                    </div>
                  </div>
                  <div className="lt-discovery-cats">
                    {DOMAIN_CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className="lt-category-pill"
                        onClick={() => openRegistry(cat)}
                      >
                        {t(`home.categories.${cat}`)}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>

      <Drawer
        open={registryOpen}
        onClose={() => setRegistryOpen(false)}
        placement={isRtlLang(i18n.language) ? 'left' : 'right'}
        size="min(92vw, 780px)"
        className="lt-registry-drawer-shell"
        title={<span className="display-serif lt-title" style={{ fontSize: 22 }}>{t('home.registry')}</span>}
        styles={{ body: { padding: '0 20px 20px', display: 'flex', flexDirection: 'column' } }}
        footer={
          selectedIds.length > 0 ? (
            <div className="lt-drawer-lineup">
              <div className="lt-lineup-selection">
                <span role="status">
                  {selectedIds.length === 1
                    ? t('roundtable.chooseOneMore')
                    : t('roundtable.selected', { count: selectedIds.length })}
                </span>
                {selectedIds.map((cid) => {
                  const char = presetCharacters.find((c) => c.id === cid);
                  if (!char) return null;
                  const label = `${t('roundtable.removeFromRoundtable')}: ${t(`characters.${cid}.name`)}`;
                  return (
                    <button type="button" key={cid} aria-label={label} title={label} onClick={() => handleSelect(char)}>
                      <Avatar emoji={char.avatar} color={char.color} size="xs" />
                    </button>
                  );
                })}
              </div>
              <div className="lt-lineup-actions">
                {selectedIds.length >= 2 && (
                  <Button
                    type="text"
                    aria-label={t('chat.copyLineupLink')}
                    title={t('chat.copyLineupLink')}
                    icon={<LinkOutlined />}
                    onClick={copyLineupLink}
                  />
                )}
                <Button
                  type="text"
                  icon={<CloseOutlined />}
                  onClick={clearLineup}
                  aria-label={t('common.clearSelection')}
                  title={t('common.clearSelection')}
                />
                <Button onClick={() => setRegistryOpen(false)}>
                  {t('roundtable.doneSelecting')}
                </Button>
                {selectedIds.length >= 2 && (
                  <Button className="lt-main-action" type="primary" onClick={() => startRoundtable(selectedIds, { tasks: draftTasks })}>
                    {t('roundtable.start')}
                  </Button>
                )}
              </div>
            </div>
          ) : null
        }
      >
        <Suspense fallback={<Spin aria-label={t('home.registry')} />}>
          <CharacterGrid
            key={registryRequest.key}
            inDrawer
            initialCategory={registryRequest.category}
            onStartChat={handleStartChat}
            onSelect={handleSelect}
            selectedIds={selectedIds}
          />
        </Suspense>
      </Drawer>
      {!activeId && selectedIds.length >= 2 && editingTasks && (
        <PanelTasksDialog roster={selectedIds} initial={draftTasks}
          onCancel={() => setEditingTasks(false)} onSave={tasks => {
            setDraftTasks(tasks);
            setEditingTasks(false);
          }} />
      )}
    </div>
  );
}
