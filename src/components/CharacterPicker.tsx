import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Input, Button, Tag, Typography, Space } from 'antd';

const { CheckableTag } = Tag;
import { StarFilled } from '@ant-design/icons';
import { presetCharacters } from '../characters/presets';
import { generateCharacter } from '../characters/generator';
import { Avatar } from './Avatar';
import { useSettingsStore } from '../stores/settings';
import type { Character } from '../types';

const { Text } = Typography;

const CATEGORIES = ['all', 'philosophy', 'strategy', 'business', 'finance', 'history', 'sociology', 'psychology', 'science', 'literature', 'art', 'economics', 'politics', 'technology', 'religion', 'education'];

interface CharacterPickerProps {
  onSelect: (character: Character) => void;
  onClose: () => void;
  excludeIds?: string[];
}

export function CharacterPicker({ onSelect, onClose, excludeIds = [] }: CharacterPickerProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const favoriteCharacters = useSettingsStore((s) => s.favoriteCharacters);

  const filtered = presetCharacters.filter((c) => {
    if (excludeIds.includes(c.id)) return false;
    if (category !== 'all' && !c.domain.includes(category)) return false;
    if (search) {
      const q = search.toLowerCase();
      const name = t(`characters.${c.id}.name`).toLowerCase();
      const era = t(`characters.${c.id}.era`, { defaultValue: '' }).toLowerCase();
      const domainEn = c.domain.join(' ').toLowerCase();
      const domainLocalized = c.domain.map((d) => t(`home.categories.${d}`, { defaultValue: '' }).toLowerCase()).join(' ');
      return name.includes(q) || c.id.includes(q) || era.includes(q) || domainEn.includes(q) || domainLocalized.includes(q);
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const aFav = favoriteCharacters.includes(a.id) ? 0 : 1;
    const bFav = favoriteCharacters.includes(b.id) ? 0 : 1;
    return aFav - bFav;
  });

  const handleSelect = (char: Character) => {
    onSelect(char);
    onClose();
  };

  const handleCustom = () => {
    const trimmed = search.trim();
    if (!trimmed) return;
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
      onCancel={onClose}
      footer={null}
      title={<span className="display-serif lt-title" style={{ fontSize: 18 }}>{t('chat.addParticipant')}</span>}
      width={520}
      styles={{ body: { padding: 0 } }}
    >
      <Space orientation="vertical" style={{ width: '100%', padding: '0 24px 16px' }} size="middle">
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
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, width: '100%' }}>
          {CATEGORIES.map((c) => (
            <CheckableTag
              key={c}
              checked={category === c}
              onChange={() => setCategory(c)}
              className="lt-chip"
            >
              {t(`home.categories.${c}`)}
            </CheckableTag>
          ))}
        </div>
      </Space>
      <div style={{ maxHeight: '60vh', overflowY: 'auto' }}>
        {sorted.length === 0 ? (
          search ? (
            <div style={{ padding: 24, textAlign: 'center' }}>
              {/* The wording has to match the ACTION, and the action here is
                  "seat this person at the table" — the picker is only ever
                  opened to add a panelist to an ongoing roundtable. The home
                  page's registry button says "start a chat" because that is
                  what it does; copying that label over here told the user they
                  were about to open a private conversation, and clicking
                  actually added them to the panel. */}
              <Button type="primary" onClick={handleCustom}>{t('roundtable.addToRoundtable')} — {search}</Button>
            </div>
          ) : (
            <div style={{ padding: 24, textAlign: 'center' }}>{t('home.noMatch')}</div>
          )
        ) : (
          sorted.map((char) => (
            // A real <button>, not a div with an onClick: the picker is the
            // only way to add a panelist mid-roundtable, and a div click target
            // is unreachable by keyboard and unannounced by screen readers.
            <button
              type="button"
              key={char.id}
              onClick={() => handleSelect(char)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                width: '100%',
                padding: '10px 24px',
                cursor: 'pointer',
                textAlign: 'start',
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                font: 'inherit',
              }}
            >
              <Avatar emoji={char.avatar} color={char.color} size="sm" />
              <span style={{ flex: 1, minWidth: 0 }}>
                <Text className="display-serif lt-title" style={{ fontSize: 15 }}>
                  {t(`characters.${char.id}.name`)}
                </Text>
                <br />
                <Text type="secondary" style={{ fontSize: 12 }}>{t(`characters.${char.id}.era`)}</Text>
              </span>
              {favoriteCharacters.includes(char.id) && <StarFilled style={{ color: 'var(--ant-color-primary)' }} />}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
