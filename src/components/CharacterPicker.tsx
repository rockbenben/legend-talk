import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Input, Button, Typography } from 'antd';
import { StarFilled } from '@ant-design/icons';
import { presetCharacters } from '../characters/presets';
import { customCharacterId, generateCharacter } from '../characters/generator';
import { Avatar } from './Avatar';
import { useSettingsStore } from '../stores/settings';
import type { Character } from '../types';

const { Text } = Typography;

const CATEGORIES = ['all', 'philosophy', 'strategy', 'business', 'finance', 'history', 'sociology', 'psychology', 'science', 'literature', 'art', 'economics', 'politics', 'technology', 'religion', 'education'];

interface CharacterPickerProps {
  onSelect: (character: Character) => void;
  onClose: () => void;
  excludeIds?: string[];
  replacingName?: string;
}

export function CharacterPicker({ onSelect, onClose, excludeIds = [], replacingName }: CharacterPickerProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const favoriteCharacters = useSettingsStore((s) => s.favoriteCharacters);
  const favorites = new Set(favoriteCharacters);
  const excluded = new Set(excludeIds);
  const query = search.trim().toLowerCase();
  const alreadySeated = !!query && (excluded.has(customCharacterId(search)) || presetCharacters.some(c =>
    excluded.has(c.id) && (c.id.toLowerCase() === query || t('characters.' + c.id + '.name').toLowerCase() === query)));
  const label = replacingName
    ? t('roundtable.replaceParticipant') + ': ' + replacingName : t('chat.addParticipant');

  const filtered = presetCharacters.filter((c) => {
    if (excluded.has(c.id)) return false;
    if (category !== 'all' && !c.domain.includes(category)) return false;
    if (query) {
      const name = t(`characters.${c.id}.name`).toLowerCase();
      const era = t(`characters.${c.id}.era`, { defaultValue: '' }).toLowerCase();
      const domainEn = c.domain.join(' ').toLowerCase();
      const domainLocalized = c.domain.map((d) => t(`home.categories.${d}`, { defaultValue: '' }).toLowerCase()).join(' ');
      return name.includes(query) || c.id.includes(query) || era.includes(query) || domainEn.includes(query) || domainLocalized.includes(query);
    }
    return true;
  });

  const sorted = filtered.sort((a, b) => {
    const aFav = favorites.has(a.id) ? 0 : 1;
    const bFav = favorites.has(b.id) ? 0 : 1;
    return aFav - bFav;
  });

  const handleSelect = (char: Character) => {
    if (excluded.has(char.id)) return;
    onSelect(char);
    onClose();
  };

  const handleCustom = () => {
    const trimmed = search.trim();
    if (!trimmed || alreadySeated) return;
    const custom = generateCharacter(trimmed);
    if (!presetCharacters.find((c) => c.id === custom.id)) {
      presetCharacters.push(custom);
    }
    // Persist so the definition (name/avatar/prompt) survives a reload. Without this
    // the conversation keeps only the character id, and on reload the participant is
    // dropped and its past messages render anonymously (no name/avatar).
    useSettingsStore.getState().saveCustomCharacter({ ...custom, displayName: trimmed });
    onSelect(custom);
    onClose();
  };

  return (
    <Modal
      open
      centered
      onCancel={onClose}
      footer={null}
      title={<span className="display-serif lt-title" style={{ fontSize: 18 }}>{label}</span>}
      width={520}
      classNames={{ container: 'lt-picker-content', body: 'lt-picker-body' }}
      styles={{ body: { padding: 0 } }}
    >
      <div className="lt-picker-controls">
        <Input
          autoFocus
          allowClear
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onPressEnter={(e) => {
            if (!e.nativeEvent.isComposing && e.keyCode !== 229 && filtered.length === 0) handleCustom();
          }}
          aria-label={t('home.search')}
          placeholder={t('home.search')}
        />
        <div className="lt-picker-filters" role="group" aria-label={t('home.categoryLabel')}>
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className="lt-category-pill"
              data-active={category === c}
            >
              {t(`home.categories.${c}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="lt-picker-list">
        {sorted.length === 0 ? (
          search ? (
            <div style={{ padding: 24, textAlign: 'center' }}>
              {alreadySeated ? <Text type="secondary">{t('roundtable.alreadySeated')}</Text> : (
                <Button type="primary" className="lt-main-action" onClick={handleCustom}>
                  {t(replacingName ? 'roundtable.replaceParticipant' : 'roundtable.addToRoundtable')} — {search}
                </Button>
              )}
            </div>
          ) : (
            <div style={{ padding: 24, textAlign: 'center' }}>{t('home.noMatch')}</div>
          )
        ) : (
          sorted.map((char) => (
            <button
              type="button"
              key={char.id}
              className="lt-picker-item"
              onClick={() => handleSelect(char)}
            >
              <Avatar emoji={char.avatar} color={char.color} size="sm" />
              <span style={{ flex: 1, minWidth: 0 }}>
                <Text className="display-serif lt-title" style={{ fontSize: 16 }}>
                  {t(`characters.${char.id}.name`)}
                </Text>
                <br />
                <Text type="secondary" style={{ fontSize: 12 }}>{t(`characters.${char.id}.era`)}</Text>
              </span>
              {favorites.has(char.id) && <StarFilled style={{ color: 'var(--lt-madder)' }} />}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
