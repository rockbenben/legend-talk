import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'antd';
import { StarFilled, StarOutlined, CheckOutlined, UserAddOutlined, MessageOutlined } from '@ant-design/icons';
import { Avatar } from './Avatar';
import type { Character } from '../types';

interface CharacterCardProps {
  character: Character;
  onStartChat: (character: Character) => void;
  onSelect?: (character: Character) => void;
  selected?: boolean;
  isFavorite?: boolean;
  onToggleFavorite?: (characterId: string) => void;
}

export const CharacterCard = memo(function CharacterCard({
  character,
  onStartChat,
  onSelect,
  selected,
  isFavorite,
  onToggleFavorite,
}: CharacterCardProps) {
  const { t } = useTranslation();
  const name = t(`characters.${character.id}.name`);
  const era = t(`characters.${character.id}.era`);
  const lineupAction = t(selected ? 'roundtable.removeFromRoundtable' : 'roundtable.addToRoundtable');

  return (
    <article className="lt-character" data-selected={!!selected}>
      <div className="lt-character-heading">
        <Avatar emoji={character.avatar} color={character.color} size="md" />
        <div className="lt-character-identity">
          <h3>{name}</h3>
          <p>{[era, ...character.domain.map((d) => t(`home.categories.${d}`, d))].filter(Boolean).join(' · ')}</p>
        </div>
        {onToggleFavorite && (
          <Button
            type="text"
            size="small"
            className="lt-character-fav"
            aria-label={`${t('home.favorite')}: ${name}`}
            title={t('home.favorite')}
            aria-pressed={!!isFavorite}
            icon={isFavorite ? <StarFilled style={{ color: 'var(--lt-madder)' }} /> : <StarOutlined />}
            onClick={() => onToggleFavorite(character.id)}
          />
        )}
      </div>
      <div className="lt-character-actions">
        {onSelect && (
          <Button
            type={selected ? 'primary' : 'default'}
            size="small"
            className={selected ? 'lt-main-action lt-character-pick' : 'lt-character-pick'}
            icon={selected ? <CheckOutlined /> : <UserAddOutlined />}
            onClick={() => onSelect(character)}
            aria-pressed={!!selected}
            aria-label={`${lineupAction}: ${name}`}
          >
            {lineupAction}
          </Button>
        )}
        <Button
          type="text"
          size="small"
          className="lt-character-chat"
          icon={<MessageOutlined />}
          aria-label={`${t('home.startChat')}: ${name}`}
          onClick={() => onStartChat(character)}
        >
          {t('home.startChat')}
        </Button>
      </div>
    </article>
  );
});
