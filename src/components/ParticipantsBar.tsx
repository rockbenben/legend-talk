import { useRef, useState, type ReactNode } from 'react';
import { useLangPath } from '../hooks/useLangPath';
import { useTranslation } from 'react-i18next';
import { Button, App, Input, Modal, Popover, Tooltip } from 'antd';
import { PlusOutlined, LinkOutlined, CloseOutlined, CommentOutlined, SwapOutlined, ProfileOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { Avatar } from './Avatar';
import { PanelTasksDialog } from './PanelTasksDialog';
import { MAX_ROUNDTABLE_PARTICIPANTS } from '../utils/roundtable';
import type { Character, PanelTask, RoundtableBrief } from '../types';

interface ParticipantsBarProps {
  characters: Character[];
  conversationCharIds: string[];
  isMulti: boolean;
  isGenerating: boolean;
  currentSpeaker: string | null;
  adaptive?: boolean;
  roundJump?: ReactNode;
  roundParticipants?: string[];
  onCallOn?: (charId: string, question: string) => void;
  callOnRequiresQuestion?: boolean;
  panelTasks?: PanelTask[];
  lineupReasons?: RoundtableBrief['seats'];
  onSavePanelTasks?: (tasks: PanelTask[]) => void;
  rosterLocked?: boolean;
  onReplace?: (charId: string, invoker: HTMLElement) => void;
  onAdd: (invoker: HTMLElement) => void;
  onRemove: (charId: string) => void;
}

export function ParticipantsBar({
  characters, conversationCharIds, isMulti, isGenerating, currentSpeaker,
  adaptive = false, roundJump, roundParticipants = [], onCallOn, callOnRequiresQuestion = false, panelTasks, lineupReasons, onSavePanelTasks, rosterLocked = false, onReplace, onAdd, onRemove,
}: ParticipantsBarProps) {
  const { t } = useTranslation();
  const [nominee, setNominee] = useState<string>();
  const [question, setQuestion] = useState('');
  const nominationTriggers = useRef(new Map<string, HTMLElement>());
  const [editingTasks, setEditingTasks] = useState(false);
  const [showingReasons, setShowingReasons] = useState(false);
  const lp = useLangPath();
  const { message } = App.useApp();
  const editable = !isGenerating && !rosterLocked;

  return (
    <div className="lt-participants">
      {isMulti && (
        <div className="lt-roundtable-mode">
          <div className="lt-roundtable-mode-description">
            <strong>{t(adaptive ? 'roundtable.automaticMode' : 'roundtable.fullRosterMode')}</strong>
            {!!lineupReasons?.length ? (
              <button type="button" className="lt-lineup-jump" aria-haspopup="dialog" onClick={() => setShowingReasons(true)}>
                <InfoCircleOutlined aria-hidden="true" />{t('roundtable.lineupReasons')}
              </button>
            ) : <span>{t(adaptive ? 'roundtable.automaticPurpose' : 'roundtable.fullRosterPurpose')}</span>}
          </div>
          {roundJump}
        </div>
      )}
      {characters.length > 0 && (
        <ul className="lt-participant-list">
          {characters.map((char) => {
            const name = t(`characters.${char.id}.name`);
            const replaceLabel = t('roundtable.replaceParticipant') + ': ' + name;
            const removeLabel = `${t('roundtable.removeParticipant')}: ${name}`;
            const canCallOn = isMulti && editable && !!onCallOn;
            const callOnLabel = canCallOn ? t('roundtable.callOn', { name }) : '';
            const isListening = isMulti && isGenerating && roundParticipants.length > 0
              && currentSpeaker !== char.id && !roundParticipants.includes(char.id);
            return (
              <li className="lt-participant" key={char.id} data-speaking={isMulti && currentSpeaker === char.id}>
                <Avatar emoji={char.avatar} color={char.color} size="xs" />
                {canCallOn ? (
                  <Popover
                    open={nominee === char.id}
                    trigger="click"
                    onOpenChange={(open) => {
                      if (open) {
                        setQuestion('');
                        setNominee(char.id);
                      } else {
                        setNominee(current => current === char.id ? undefined : current);
                      }
                    }}
                    title={callOnLabel}
                    content={
                      <form className="lt-nominate" onSubmit={(e) => {
                        e.preventDefault();
                        if (callOnRequiresQuestion && !question.trim()) return;
                        setNominee(undefined);
                        onCallOn?.(char.id, question.trim());
                      }} onKeyDown={e => {
                        if (e.key !== 'Escape') return;
                        e.preventDefault();
                        e.stopPropagation();
                        nominationTriggers.current.get(char.id)?.focus();
                        setNominee(undefined);
                      }}>
                        <Input
                          value={question}
                          onChange={e => setQuestion(e.target.value)}
                          aria-label={t('roundtable.guestQuestion')}
                          placeholder={t('roundtable.guestQuestion')}
                          maxLength={360}
                          autoFocus
                        />
                        <Button type="primary" size="small" htmlType="submit"
                          disabled={callOnRequiresQuestion && !question.trim()}>
                          {t('roundtable.askGuest')}
                        </Button>
                      </form>
                    }
                  >
                    <Button type="text" size="small" icon={<CommentOutlined />}
                      ref={element => {
                        if (element) nominationTriggers.current.set(char.id, element);
                        else nominationTriggers.current.delete(char.id);
                      }}
                      aria-label={callOnLabel} aria-expanded={nominee === char.id}>
                      {name}
                    </Button>
                  </Popover>
                ) : <span>{name}</span>}
                {isListening && (
                  <span className="text-xs text-[var(--lt-ink-soft)]">{t('roundtable.listening')}</span>
                )}
                {isMulti && currentSpeaker === char.id && (
                  <span className="lt-speaking-dot" aria-hidden="true" />
                )}
                {isMulti && editable && onReplace && (
                  <Button
                    type="text"
                    size="small"
                    icon={<SwapOutlined />}
                    onClick={event => onReplace(char.id, event.currentTarget)}
                    aria-label={replaceLabel}
                    title={replaceLabel}
                  />
                )}
                {isMulti && editable && conversationCharIds.length > 2 && (
                  <Button
                    type="text"
                    size="small"
                    icon={<CloseOutlined style={{ fontSize: 10 }} />}
                    onClick={() => onRemove(char.id)}
                    aria-label={removeLabel}
                    title={removeLabel}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!isGenerating && (
        <div className="lt-participant-tools">
          <Button className="lt-add" icon={<PlusOutlined />} onClick={event => onAdd(event.currentTarget)}
            aria-label={t('chat.addParticipant')} title={t('chat.addParticipant')}
            disabled={!editable || conversationCharIds.length >= MAX_ROUNDTABLE_PARTICIPANTS}>
            <span className="lt-participant-invite-label">{t('chat.addParticipant')}</span>
          </Button>
          {isMulti && onSavePanelTasks && (
            <Button type="text" icon={<ProfileOutlined />} aria-label={t('roundtable.panelTasks')} disabled={!editable} onClick={() => setEditingTasks(true)}>
              {t('roundtable.panelTasks')}
            </Button>
          )}
          <Tooltip title={t('chat.copyLineupLink')} trigger={['hover', 'focus']}>
            <Button
              type="text"
              icon={<LinkOutlined />}
              aria-label={t('chat.copyLineupLink')} title={t('chat.copyLineupLink')}
              disabled={conversationCharIds.length === 0}
              onClick={async () => {
                const url = `${window.location.origin}${window.location.pathname}#${lp('/chat')}?chars=${conversationCharIds.join(',')}`;
                try {
                  await navigator.clipboard.writeText(url);
                  message.success(t('chat.linkCopied'));
                } catch {
                  message.error(t('chat.copyFailed'));
                }
              }}
            />
          </Tooltip>
        </div>
      )}
      {isMulti && !!lineupReasons?.length && (
        <Modal open={showingReasons} centered title={t('roundtable.lineupReasons')} footer={null}
          onCancel={() => setShowingReasons(false)}>
          <ul className="lt-lineup-reason-list">
            {lineupReasons.map(({ id, contribution }) => (
              <li key={id}><strong>{t('characters.' + id + '.name')}</strong> <span>{contribution}</span></li>
            ))}
          </ul>
        </Modal>
      )}
      {isMulti && editable && editingTasks && onSavePanelTasks && (
        <PanelTasksDialog roster={characters.map(char => char.id)} initial={panelTasks}
          onCancel={() => setEditingTasks(false)} onSave={tasks => {
            onSavePanelTasks(tasks);
            setEditingTasks(false);
          }} />
      )}
    </div>
  );
}

export function PanelTaskSummary({ panelTasks }: { panelTasks?: PanelTask[] }) {
  const { t } = useTranslation();
  if (!panelTasks?.length) return null;
  return (
    <div className="lt-lineup-disclosures">
      <details className="lt-lineup-brief">
        <summary>{t('roundtable.panelTasks')}</summary>
        <ul>
          {panelTasks.map(({ id, task }) => (
            <li key={id}><strong>{t('characters.' + id + '.name')}</strong> <span>{task}</span></li>
          ))}
        </ul>
      </details>
    </div>
  );
}
