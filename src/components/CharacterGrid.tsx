import { useLangPath } from '../hooks/useLangPath';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Button, App, Select } from 'antd';
import { PlusOutlined, LinkOutlined, SearchOutlined } from '@ant-design/icons';
import { CharacterCard } from './CharacterCard';
import { CharacterEditor } from './CharacterEditor';
import { presetCharacters } from '../characters/presets';
import { generateCharacter } from '../characters/generator';
import { useSettingsStore } from '../stores/settings';
import type { Character } from '../types';

interface CharacterGridProps {
  onStartChat: (character: Character) => void;
  onSelect?: (character: Character) => void;
  selectedIds?: string[];
}

const CATEGORIES = ['all', 'philosophy', 'technology', 'business', 'strategy', 'science', 'psychology', 'economics', 'history', 'politics', 'literature', 'art', 'finance', 'education', 'religion', 'sociology', 'custom'];

export function CharacterGrid({ onStartChat, onSelect, selectedIds = [] }: CharacterGridProps) {
  const { t } = useTranslation();
  const lp = useLangPath();
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [showEditor, setShowEditor] = useState(false);
  const favoriteCharacters = useSettingsStore((s) => s.favoriteCharacters);
  const toggleFavorite = useSettingsStore((s) => s.toggleFavorite);

  const query = search.trim().toLowerCase();
  const matches = presetCharacters.filter((c) =>
    !query || t(`characters.${c.id}.name`).toLowerCase().includes(query) || c.id.includes(query),
  );
  const filtered = matches.filter((c) => category === 'all' || c.domain.includes(category));
  const canCreateFromSearch = Boolean(query) && matches.length === 0;

  const sorted = [...filtered].sort((a, b) => {
    const aFav = favoriteCharacters.includes(a.id) ? 0 : 1;
    const bFav = favoriteCharacters.includes(b.id) ? 0 : 1;
    if (aFav !== bFav) return aFav - bFav;
    const aCustom = a.domain.includes('custom') ? 0 : 1;
    const bCustom = b.domain.includes('custom') ? 0 : 1;
    return aCustom - bCustom;
  });

  const handleSearchSubmit = () => {
    if (canCreateFromSearch) {
      const custom = generateCharacter(search.trim());
      // Persist so the character survives a reload (same reason as CharacterPicker) —
      // otherwise the conversation keeps only the id and the definition is lost.
      useSettingsStore.getState().saveCustomCharacter({ ...custom, displayName: search.trim() });
      onStartChat(custom);
    }
  };

  const copyCategoryLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#${lp('/chat')}?category=${category}`;
    try {
      await navigator.clipboard.writeText(url);
      message.success(t('chat.linkCopied'));
    } catch {
      message.error(t('chat.copyFailed'));
    }
  };

  return (
    <div>
      <div className="lt-registry-tools">
        <Input
          className="lt-registry-search"
          size="large"
          allowClear
          aria-label={t('home.search')}
          prefix={<SearchOutlined />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onPressEnter={(e) => {
            if (!e.nativeEvent.isComposing && e.keyCode !== 229) handleSearchSubmit();
          }}
          placeholder={t('home.search')}
        />
        <div className="lt-registry-category">
          <Select
            size="large"
            aria-label={t('home.categoryLabel')}
            value={category}
            onChange={setCategory}
            options={CATEGORIES.map((value) => ({
              value, label: t(value === 'all' ? 'home.allCategories' : `home.categories.${value}`),
            }))}
          />
          {category !== 'all' && category !== 'custom' && (
            <Button type="text" size="large" icon={<LinkOutlined />} onClick={copyCategoryLink} aria-label={t('chat.copyCategoryLink')} title={t('chat.copyCategoryLink')} />
          )}
        </div>
        <Button size="large" icon={<PlusOutlined />} onClick={() => setShowEditor(true)}>
          {t('chat.createCharacter')}
        </Button>
      </div>
      <div className="lt-character-grid">
        {sorted.map((c) => (
          <CharacterCard
            key={c.id}
            character={c}
            onStartChat={onStartChat}
            onSelect={onSelect}
            selected={selectedIds.includes(c.id)}
            isFavorite={favoriteCharacters.includes(c.id)}
            onToggleFavorite={toggleFavorite}
          />
        ))}
      </div>
      {filtered.length === 0 && (
        <div className="lt-registry-empty">
          <p>{t(canCreateFromSearch ? 'home.noMatch' : 'home.noFilterMatch')}</p>
          {canCreateFromSearch ? (
            <Button type="primary" onClick={handleSearchSubmit}>{t('home.startChat')} — {search.trim()}</Button>
          ) : (
            <Button onClick={() => setCategory('all')}>{t('home.allCategories')}</Button>
          )}
        </div>
      )}
      {showEditor && (
        <CharacterEditor
          onClose={() => setShowEditor(false)}
          onStartChat={(id) => {
            const char = presetCharacters.find((c) => c.id === id);
            if (char) onStartChat(char);
          }}
        />
      )}
    </div>
  );
}
