import { useState, useRef, useEffect } from 'react';
import { useLangPath } from '../hooks/useLangPath';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { App, Button, Dropdown, Tooltip } from 'antd';
import { CheckOutlined, EllipsisOutlined, ExportOutlined, FileTextOutlined, LoadingOutlined, PlusOutlined, ShareAltOutlined } from '@ant-design/icons';
import { useConversationStore } from '../stores/conversations';
import { useSettingsStore } from '../stores/settings';
import { exportAsMarkdown, exportAsJSON, downloadFile, generateShareCard } from '../utils/export';
import type { Conversation, Character } from '../types';

interface ActionBarProps {
  conversation: Conversation;
  characters: Character[];
  displayTitle: string;
  busy: boolean;
  shareStatus: 'idle' | 'sharing' | 'copied' | 'tooLong';
  onSummarize: () => void;
  onShare: () => void;
}

export function ActionBar({
  conversation, characters, displayTitle, busy, shareStatus, onSummarize, onShare,
}: ActionBarProps) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const lp = useLangPath();
  const createConversation = useConversationStore((s) => s.createConversation);
  const shareCardEndpoint = useSettingsStore((s) => s.shareCardEndpoint);
  const corsProxy = useSettingsStore((s) => s.corsProxy);
  const [generatingCard, setGeneratingCard] = useState(false);
  const cardAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => cardAbortRef.current?.abort(), []);

  const charNames = Object.fromEntries(
    characters.map((c) => [c.id, t(`characters.${c.id}.name`)]),
  );

  const handleExportMarkdown = () => {
    const md = exportAsMarkdown(conversation, charNames, displayTitle);
    downloadFile(md, `${displayTitle}.md`, 'text/markdown');
  };

  const handleExportJSON = () => {
    const json = exportAsJSON(conversation, charNames, displayTitle);
    downloadFile(json, `${displayTitle}.json`, 'application/json');
  };

  const handleShareCard = async (mode: 'zip' | 'long') => {
    if (cardAbortRef.current) return;
    const controller = new AbortController();
    cardAbortRef.current = controller;
    setGeneratingCard(true);
    try {
      await generateShareCard(shareCardEndpoint, conversation, charNames, displayTitle, mode, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) message.error(t(err instanceof TypeError ? 'chat.cardNetworkError' : 'chat.cardError'));
    } finally {
      cardAbortRef.current = null;
      setGeneratingCard(false);
    }
  };

  const exportItems = [
    { key: 'md', label: 'Markdown', onClick: handleExportMarkdown },
    { key: 'json', label: 'JSON', onClick: handleExportJSON },
    ...(shareCardEndpoint ? [
      { type: 'divider' as const },
      { key: 'zip', label: t('chat.shareCardZip'), onClick: () => handleShareCard('zip'), disabled: generatingCard },
      { key: 'long', label: t('chat.shareCardLong'), onClick: () => handleShareCard('long'), disabled: generatingCard },
    ] : []),
    ...(generatingCard ? [
      { type: 'divider' as const },
      { key: 'stop-card', label: t('chat.stop'), onClick: () => cardAbortRef.current?.abort() },
    ] : []),
  ];

  if (!conversation.messages.length) return null;
  const shareLabel = t(shareStatus === 'copied' ? 'chat.copied' : 'chat.share');

  return (
    <div className="lt-chat-tools">
      <Tooltip
        // The share flow hands the whole conversation to the relay to get a
        // short link — that is the one place this app sends a conversation
        // somewhere the user did not point it at. Say so at the button that
        // does it, and name the address it goes to.
        // trigger: hover AND focus — a hover-only tooltip hides the text from
        // keyboard and touch users (this repo's own rule).
        title={corsProxy.trim() ? t('chat.shareViaRelay', { address: corsProxy.replace(/\/+$/, '') }) : shareLabel}
        trigger={['hover', 'focus']}
      >
        <Button
          onClick={onShare}
          disabled={busy}
          loading={shareStatus === 'sharing'}
          icon={shareStatus === 'copied' ? <CheckOutlined /> : <ShareAltOutlined />}
          aria-label={shareLabel}
        >
          <span className="lt-chat-tool-label">{shareLabel}</span>
        </Button>
      </Tooltip>
      <Dropdown trigger={['click']} menu={{ items: exportItems }}>
        <Button type="text" disabled={busy && !generatingCard} icon={generatingCard ? <LoadingOutlined /> : <ExportOutlined />}
          aria-label={t(generatingCard ? 'chat.generatingCard' : 'chat.export')} title={t(generatingCard ? 'chat.generatingCard' : 'chat.export')} />
      </Dropdown>
      <Dropdown
        trigger={['click']}
        menu={{ items: [
          { key: 'summarize', icon: <FileTextOutlined />, label: t('chat.summarize'), onClick: onSummarize, disabled: busy },
          { key: 'new', icon: <PlusOutlined />, label: t('chat.newWithSame'), disabled: busy, onClick: () => {
            const type = conversation.characters.length > 1 ? 'roundtable' : 'single';
            const convId = createConversation(type, conversation.characters);
            navigate(lp(`/chat/${convId}`));
          } },
        ] }}
      >
        <Button type="text" disabled={busy} icon={<EllipsisOutlined />} aria-label={t('nav.more')} title={t('nav.more')} />
      </Dropdown>
    </div>
  );
}
