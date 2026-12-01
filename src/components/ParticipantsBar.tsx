import { useLangPath } from '../hooks/useLangPath';
import { useTranslation } from 'react-i18next';
import { Button, App, Tooltip } from 'antd';
import { PlusOutlined, LinkOutlined, CloseOutlined } from '@ant-design/icons';
import { Avatar } from './Avatar';
import type { Character } from '../types';

interface ParticipantsBarProps {
  characters: Character[];
  conversationCharIds: string[];
  isMulti: boolean;
  isGenerating: boolean;
  currentSpeaker: string | null;
  onAdd: () => void;
  onRemove: (charId: string) => void;
}

export function ParticipantsBar({
  characters, conversationCharIds, isMulti, isGenerating, currentSpeaker, onAdd, onRemove,
}: ParticipantsBarProps) {
  const { t } = useTranslation();
  const lp = useLangPath();
  const { message } = App.useApp();

  return (
    <div className="lt-participants">
      {characters.length > 0 && (
        <ul className="lt-participant-list">
          {characters.map((char) => {
            const name = t(`characters.${char.id}.name`);
            const removeLabel = `${t('roundtable.removeParticipant')}: ${name}`;
            return (
              <li className="lt-participant" key={char.id} data-speaking={isMulti && currentSpeaker === char.id}>
                <Avatar emoji={char.avatar} color={char.color} size="xs" />
                <span>{name}</span>
                {isMulti && currentSpeaker === char.id && (
                  <span className="lt-speaking-dot" aria-hidden="true" />
                )}
                {isMulti && !isGenerating && conversationCharIds.length > 2 && (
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
          <Button className="lt-add" icon={<PlusOutlined />} onClick={onAdd}>
            {t('chat.addParticipant')}
          </Button>
          <Tooltip title={t('chat.copyLineupLink')} trigger={['hover', 'focus']}>
            <Button
              type="text"
              icon={<LinkOutlined />}
              aria-label={t('chat.copyLineupLink')}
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
    </div>
  );
}
