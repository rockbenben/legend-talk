import { useLangPath } from '../hooks/useLangPath';
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Input, Button, Alert, App } from 'antd';
import { ArrowDownOutlined, ArrowRightOutlined, SwapOutlined, CloseOutlined, LinkOutlined } from '@ant-design/icons';
import { ConversationList } from '../components/ConversationList';
import { ChatView } from '../components/ChatView';
import { CharacterGrid } from '../components/CharacterGrid';
import { Avatar } from '../components/Avatar';
import { useConversationStore } from '../stores/conversations';
import { useSettingsStore } from '../stores/settings';
import { isProviderConfigured } from '../utils/prompt';
import { presetCharacters } from '../characters/presets';
import { generateCharacter } from '../characters/generator';
import { roundtableTemplates } from '../characters/templates';
import { WIDE_COLUMN } from '../utils/layout';
import type { WorkspaceOutletContext } from '../components/Layout';
import type { Character } from '../types';

const MAX_PARTICIPANTS = 10;

export function ChatPage() {
  const { id } = useParams<{ id?: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const lp = useLangPath();
  const { historyOpen, closeHistory } = useOutletContext<WorkspaceOutletContext>();
  const { message } = App.useApp();
  const createConversation = useConversationStore((s) => s.createConversation);
  // ⚠ 判据只有一份（prompt.ts）—— 见 ChatView 同处的说明。
  const isConfigured = useSettingsStore(isProviderConfigured);
  const [searchParams] = useSearchParams();

  const charsParam = searchParams.get('chars');
  const categoryParam = searchParams.get('category');

  useEffect(() => {
    if (id) return;
    if (!charsParam && !categoryParam) return;

    let charIds: string[] = [];

    if (charsParam) {
      const names = charsParam.split(',').map((s) => s.trim()).filter(Boolean);
      for (const name of names) {
        if (charIds.length >= MAX_PARTICIPANTS) break;
        const lower = name.toLowerCase();
        const found = presetCharacters.find(
          (p) => p.id === lower || t(`characters.${p.id}.name`).toLowerCase() === lower || t(`characters.${p.id}.name`) === name,
        );
        if (found) {
          if (!charIds.includes(found.id)) charIds.push(found.id);
        } else {
          const custom = generateCharacter(name);
          if (!presetCharacters.find((c) => c.id === custom.id)) presetCharacters.push(custom);
          // Persist so a deep-linked custom character survives a reload instead of
          // being dropped from the conversation (keeps its name/avatar attribution).
          useSettingsStore.getState().saveCustomCharacter({ ...custom, displayName: name });
          if (!charIds.includes(custom.id)) charIds.push(custom.id);
        }
      }
    } else if (categoryParam) {
      charIds = presetCharacters
        .filter((c) => c.domain.includes(categoryParam))
        .map((c) => c.id)
        .slice(0, MAX_PARTICIPANTS);
    }

    if (charIds.length === 0) return;

    const type = charIds.length === 1 ? 'single' : 'roundtable';
    const convId = createConversation(type, charIds);
    navigate(lp(`/chat/${convId}`), { replace: true });
  }, [id, charsParam, categoryParam, createConversation, navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  const conversation = useConversationStore((s) =>
    id ? s.conversations.find((c) => c.id === id) : undefined,
  );

  const validId = id && conversation ? id : undefined;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [topicInput, setTopicInput] = useState('');
  const registryRef = useRef<HTMLElement>(null);

  const showRegistry = () => {
    registryRef.current?.focus({ preventScroll: true });
    registryRef.current?.scrollIntoView({ block: 'start' });
  };

  const handleAutoRoundtable = () => {
    const topic = topicInput.trim();
    if (!topic) return;
    const convId = createConversation('roundtable', [], topic);
    setTopicInput('');
    navigate(lp(`/chat/${convId}`));
  };

  const handleStartChat = (character: Character) => {
    const exists = presetCharacters.find((c) => c.id === character.id);
    if (!exists) presetCharacters.push(character);
    const convId = createConversation('single', [character.id]);
    navigate(lp(`/chat/${convId}`));
  };

  const handleSelect = (character: Character) => {
    setSelectedIds((prev) =>
      prev.includes(character.id)
        ? prev.filter((cid) => cid !== character.id)
        : prev.length < MAX_PARTICIPANTS
          ? [...prev, character.id]
          : prev,
    );
  };

  const startRoundtable = () => {
    if (selectedIds.length >= 2) {
      const convId = createConversation('roundtable', selectedIds);
      setSelectedIds([]);
      navigate(lp(`/chat/${convId}`));
    }
  };

  return (
    <div className="lt-workspace">
      <ConversationList activeId={validId} mobileOpen={historyOpen} onCloseMobile={closeHistory} />
      <div className="lt-workspace-content">
        {validId ? <ChatView conversationId={validId} /> : (
          <>
            <div className="lt-home-scroll">
              <div className="lt-home" style={WIDE_COLUMN}>
                <section className="lt-home-hero" aria-labelledby="home-title">
                  <div className="lt-home-intro">
                    <h1 id="home-title">{t('home.title')}</h1>
                    <p className="lt-home-subtitle">{t('home.subtitle')}</p>
                    <form className="lt-topic-form" onSubmit={(e) => { e.preventDefault(); handleAutoRoundtable(); }}>
                      <label htmlFor="roundtable-topic">{t('home.topicLabel')}</label>
                      <Input.TextArea
                        id="roundtable-topic"
                        variant="borderless"
                        autoSize={{ minRows: 2, maxRows: 5 }}
                        value={topicInput}
                        onChange={(e) => setTopicInput(e.target.value)}
                        onPressEnter={(e) => {
                          if (e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                          e.preventDefault();
                          handleAutoRoundtable();
                        }}
                        placeholder={t('home.topicPlaceholder')}
                      />
                      <Button
                        className="lt-main-action"
                        type="primary"
                        htmlType="submit"
                        size="large"
                        disabled={!topicInput.trim()}
                        icon={<ArrowRightOutlined className="rtl:-scale-x-100" />}
                        iconPlacement="end"
                      >
                        {t('home.autoRoundtable')}
                      </Button>
                    </form>
                    {!isConfigured && (
                      <div className="lt-column">
                        <Alert
                          className="lt-note"
                          type="warning"
                          showIcon
                          title={t('home.apiKeyBanner')}
                          action={<Button type="link" size="small" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>}
                        />
                      </div>
                    )}
                    <Button className="lt-registry-jump" type="text" icon={<ArrowDownOutlined />} onClick={showRegistry}>
                      {t('home.pickPanelists')}
                    </Button>
                  </div>
                  <div className="lt-home-engraving" aria-hidden="true">
                    <img src={`${import.meta.env.BASE_URL}roundtable-engraving.webp`} width={840} height={840} loading="lazy" alt="" />
                  </div>
                </section>

                <section className="lt-home-section" aria-labelledby="templates-title">
                  <div className="lt-home-section-heading">
                    <h2 id="templates-title">{t('home.templates')}</h2>
                    <Button
                      type="text"
                      icon={<SwapOutlined />}
                      onClick={() => {
                        const pool = [...presetCharacters];
                        const charIds = Array.from({ length: 5 }, () =>
                          pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id,
                        );
                        navigate(lp(`/chat/${createConversation('roundtable', charIds)}`));
                      }}
                    >
                      {t('home.randomRoundtable')}
                    </Button>
                  </div>
                  <div className="lt-template-grid">
                    {roundtableTemplates.map((tpl) => {
                      const name = t(`templates.${tpl.id}.name`);
                      return (
                        <button
                          type="button"
                          className="lt-template"
                          key={tpl.id}
                          onClick={() => navigate(lp(`/chat/${createConversation('roundtable', tpl.characters, name, tpl.id)}`))}
                        >
                          <span className="lt-avatar-stack" aria-hidden="true">
                            {tpl.characters.slice(0, 3).map((cid) => {
                              const char = presetCharacters.find((c) => c.id === cid);
                              return char && <span key={cid}><Avatar emoji={char.avatar} color={char.color} size="xs" /></span>;
                            })}
                          </span>
                          <span className="lt-template-name">{name}</span>
                          <ArrowRightOutlined className="lt-template-arrow rtl:-scale-x-100" />
                          <span className="lt-template-description">{t(`templates.${tpl.id}.description`)}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="lt-home-section" ref={registryRef} tabIndex={-1} aria-labelledby="registry-title">
                  <div className="lt-home-section-heading">
                    <h2 id="registry-title">{t('home.registry')}</h2>
                  </div>
                  <CharacterGrid onStartChat={handleStartChat} onSelect={handleSelect} selectedIds={selectedIds} />
                </section>
              </div>
            </div>

            {selectedIds.length > 0 && (
              <div className="lt-lineup-tray">
                <div className="lt-lineup-inner" style={WIDE_COLUMN}>
                  <div className="lt-lineup-selection">
                    <span role="status">
                      {selectedIds.length === 1 ? t('roundtable.chooseOneMore') : t('roundtable.selected', { count: selectedIds.length })}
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
                        onClick={async () => {
                          const url = `${window.location.origin}${window.location.pathname}#${lp('/chat')}?chars=${selectedIds.join(',')}`;
                          try {
                            await navigator.clipboard.writeText(url);
                            message.success(t('chat.linkCopied'));
                          } catch {
                            message.error(t('chat.copyFailed'));
                          }
                        }}
                      />
                    )}
                    <Button type="text" icon={<CloseOutlined />} onClick={() => setSelectedIds([])} aria-label={t('common.clearSelection')} title={t('common.clearSelection')} />
                    <Button className="lt-main-action" type="primary" onClick={startRoundtable} disabled={selectedIds.length < 2}>
                      {t('roundtable.start')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
