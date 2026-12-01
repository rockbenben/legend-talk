import { useLangPath } from '../hooks/useLangPath';
import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Drawer, Input, Button, Dropdown, Modal } from 'antd';
import {
  PlusOutlined,
  HistoryOutlined,
  EllipsisOutlined,
  EditOutlined,
  DeleteOutlined,
  CommentOutlined,
  MenuFoldOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useConversationStore } from '../stores/conversations';
import { presetCharacters } from '../characters/presets';
import { Avatar } from './Avatar';
import { isRtlLang } from '../utils/lang';

/** Short relative time: "this minute", "5m", "3h", "Yesterday", or "Mar 14". */
function formatRelative(ts: number, lng: string): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  // Under a minute used to render a bare "·", which reads as a rendering
  // glitch rather than a time. Intl already has the phrase in every locale
  // ("此刻" / "this minute" / "1 分以内") — no new string needed.
  if (min < 1) return new Intl.RelativeTimeFormat(lng, { numeric: 'auto', style: 'short' }).format(0, 'minute');
  if (min < 60) return new Intl.RelativeTimeFormat(lng, { numeric: 'auto', style: 'short' }).format(-min, 'minute');
  const hr = Math.floor(diff / 3600000);
  if (hr < 24) return new Intl.RelativeTimeFormat(lng, { numeric: 'auto', style: 'short' }).format(-hr, 'hour');
  const day = Math.floor(diff / 86400000);
  if (day < 7) return new Intl.RelativeTimeFormat(lng, { numeric: 'auto', style: 'short' }).format(-day, 'day');
  return new Intl.DateTimeFormat(lng, { month: 'short', day: 'numeric' }).format(ts);
}

interface ConversationListProps {
  activeId?: string;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  defaultCollapsed?: boolean;
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  return isMobile;
}

export function ConversationList({ activeId, mobileOpen, onCloseMobile, defaultCollapsed = false }: ConversationListProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lp = useLangPath();
  const conversations = useConversationStore((s) => s.conversations);
  const deleteConversation = useConversationStore((s) => s.deleteConversation);
  const renameConversation = useConversationStore((s) => s.renameConversation);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const isMobile = useIsMobile();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [searchQuery, setSearchQuery] = useState('');

  const getDisplayTitle = (conv: typeof conversations[0]) => {
    if (conv.title) return conv.title;
    return conv.characters
      .map((id) => {
        const c = presetCharacters.find((p) => p.id === id);
        return c ? (t(`characters.${c.id}.name`)) : id;
      })
      .join(', ') || t('chat.untitled');
  };

  const filteredConversations = useMemo(() => {
    // 按【最近活跃】排序,不是按创建顺序。存储里的数组是创建顺序(createConversation
    // 往前插),但每条消息都会 bump updatedAt,标签又正是拿 updatedAt 显示的 ——
    // 于是"你三天前开的对话今天接着聊"会停在老位置上,标签却写着"此刻",
    // 整个列表的时间标签和顺序互相打架。只改渲染顺序,不动存储。
    const ordered = [...conversations].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
    );
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter((conv) => {
      const title = getDisplayTitle(conv).toLowerCase();
      if (title.includes(q)) return true;
      const charNames = conv.characters
        .map((id) => {
          const c = presetCharacters.find((p) => p.id === id);
          return c ? t(`characters.${c.id}.name`).toLowerCase() : id.toLowerCase();
        })
        .join(' ');
      if (charNames.includes(q)) return true;
      return conv.messages.some((m) => m.content.toLowerCase().includes(q));
    });
  }, [conversations, searchQuery, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const startEditing = (conv: typeof conversations[0]) => {
    setEditingId(conv.id);
    setEditValue(getDisplayTitle(conv));
  };

  const finishEditing = () => {
    if (editingId && editValue.trim()) renameConversation(editingId, editValue.trim());
    setEditingId(null);
  };

  const newConversation = () => {
    navigate(lp('/chat'));
    onCloseMobile?.();
  };

  const renderListBody = () => (
    <div className="lt-history">
      {!isMobile && (
        <div className="lt-history-heading">
          <h2>{t('nav.history')}</h2>
          <Button
            type="text"
            icon={<MenuFoldOutlined className="rtl:-scale-x-100" />}
            aria-label={t('nav.hideHistory')}
            title={t('nav.hideHistory')}
            onClick={() => setCollapsed(true)}
          />
        </div>
      )}
      <div className="lt-history-controls">
        <Button className="lt-history-new" icon={<PlusOutlined />} onClick={newConversation} block>
          {t('chat.newChat')}
        </Button>
        <Input
          allowClear
          variant="borderless"
          aria-label={t('chat.searchConversations')}
          placeholder={t('chat.searchConversations')}
          prefix={<SearchOutlined />}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>
      <div className="lt-history-list">
        {filteredConversations.length === 0 ? (
          <p className="lt-history-empty">
            {searchQuery.trim() ? t('chat.noSearchResults') : t('chat.noConversations')}
          </p>
        ) : (
          filteredConversations.map((conv) => {
            const title = getDisplayTitle(conv);
            const isActive = activeId === conv.id;
            const chars = conv.characters
              .map((id) => presetCharacters.find((p) => p.id === id))
              .filter((c): c is NonNullable<typeof c> => !!c);
            const time = formatRelative(conv.updatedAt || conv.createdAt, i18n.language);
            return (
              <div key={conv.id} className="lt-history-row" data-active={isActive}>
                {editingId === conv.id ? (
                  <Input
                    size="small"
                    autoFocus
                    aria-label={t('chat.rename')}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={finishEditing}
                    onPressEnter={(e) => { if (!e.nativeEvent.isComposing && e.keyCode !== 229) finishEditing(); }}
                    onKeyDown={(e) => { if (e.key === 'Escape') setEditingId(null); }}
                  />
                ) : (
                  <Link
                    to={lp('/chat/' + conv.id)}
                    className="lt-history-link"
                    aria-label={title}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={onCloseMobile}
                  >
                    <span className="lt-history-title" title={title}>{title}</span>
                    <span className="lt-history-meta" aria-hidden="true">
                      <span className="lt-avatar-stack">
                        {chars.slice(0, 3).map((c) => (
                          <span key={c.id}><Avatar emoji={c.avatar} color={c.color} size="xs" /></span>
                        ))}
                        {chars.length === 0 && <CommentOutlined />}
                      </span>
                      {time}
                    </span>
                  </Link>
                )}
                <Dropdown
                  trigger={['click']}
                  menu={{ items: [
                    { key: 'rename', icon: <EditOutlined />, label: t('chat.rename'), onClick: () => startEditing(conv) },
                    { key: 'delete', icon: <DeleteOutlined />, label: t('chat.deleteConversation'), danger: true, onClick: () => setDeleting({ id: conv.id, title }) },
                  ] }}
                >
                  <Button
                    type="text"
                    size="small"
                    className="lt-history-more lt-reveal"
                    icon={<EllipsisOutlined />}
                    aria-label={`${t('nav.more')}: ${title}`}
                    title={t('nav.more')}
                  />
                </Dropdown>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <>
      {isMobile ? (
        <Drawer
          title={t('nav.history')}
          placement={isRtlLang(i18n.language) ? 'right' : 'left'}
          open={mobileOpen}
          onClose={onCloseMobile}
          size="min(86vw, 340px)"
          className="lt-history-drawer"
          styles={{ body: { padding: 0 } }}
        >
          {renderListBody()}
        </Drawer>
      ) : (
        <aside className={collapsed ? 'lt-history-rail' : 'lt-history-panel'} aria-label={t('nav.history')}>
          {collapsed ? (
            <>
              <Button type="text" icon={<HistoryOutlined />} onClick={() => setCollapsed(false)} aria-label={t('nav.history')} title={t('nav.history')} />
              <Button type="text" icon={<PlusOutlined />} onClick={newConversation} aria-label={t('chat.newChat')} title={t('chat.newChat')} />
            </>
          ) : renderListBody()}
        </aside>
      )}
      <Modal
        open={deleting !== null}
        title={t('chat.deleteConversation')}
        okText={t('chat.deleteConversation')}
        okButtonProps={{ danger: true }}
        onCancel={() => setDeleting(null)}
        onOk={() => {
          if (!deleting) return;
          deleteConversation(deleting.id);
          if (activeId === deleting.id) navigate(lp('/chat'));
          setDeleting(null);
        }}
      >
        <p className="lt-delete-title">{deleting?.title}</p>
      </Modal>
    </>
  );
}
