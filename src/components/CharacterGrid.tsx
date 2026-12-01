import { useLangPath } from '../hooks/useLangPath';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Button, App } from 'antd';
import { PlusOutlined, LinkOutlined, SearchOutlined, StarFilled } from '@ant-design/icons';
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
  initialCategory?: string;
  inDrawer?: boolean;
}

const DOMAIN_CATEGORIES = [
  'philosophy',
  'technology',
  'business',
  'strategy',
  'science',
  'psychology',
  'economics',
  'history',
  'politics',
  'literature',
  'art',
  'finance',
  'education',
  'religion',
  'sociology',
  'custom',
];

const INITIAL_PAGE_SIZE = 24;

export function CharacterGrid({
  onStartChat,
  onSelect,
  selectedIds = [],
  initialCategory = 'all',
  inDrawer = false,
}: CharacterGridProps) {
  const { t } = useTranslation();
  const lp = useLangPath();
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(initialCategory);
  const [showAll, setShowAll] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const favoriteCharacters = useSettingsStore((s) => s.favoriteCharacters);
  const toggleFavorite = useSettingsStore((s) => s.toggleFavorite);

  useEffect(() => {
    setCategory(initialCategory);
    setShowAll(false);
  }, [initialCategory]);

  const query = search.trim().toLowerCase();
  const matches = presetCharacters.filter((c) =>
    !query || t(`characters.${c.id}.name`).toLowerCase().includes(query) || c.id.includes(query),
  );
  const filtered = matches.filter((c) => {
    if (category === 'all') return true;
    if (category === 'favorites') return favoriteCharacters.includes(c.id);
    return c.domain.includes(category);
  });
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

  const categories = ['all', 'favorites', ...DOMAIN_CATEGORIES];

  const visible = showAll || query || sorted.length <= INITIAL_PAGE_SIZE
    ? sorted
    : sorted.slice(0, INITIAL_PAGE_SIZE);

  return (
    <div className={inDrawer ? 'lt-registry lt-registry-drawer' : 'lt-registry'}>
      <div className="lt-registry-header">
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
          {category !== 'all' && category !== 'favorites' && category !== 'custom' && (
            <Button
              type="text"
              size="large"
              icon={<LinkOutlined />}
              onClick={copyCategoryLink}
              aria-label={t('chat.copyCategoryLink')}
              title={t('chat.copyCategoryLink')}
            />
          )}
          <Button size="large" icon={<PlusOutlined />} onClick={() => setShowEditor(true)}>
            {t('chat.createCharacter')}
          </Button>
        </div>
        <div className="lt-category-pills" role="tablist" aria-label={t('home.categoryLabel')}>
          {categories.map((value) => {
            const active = category === value;
            const label =
              value === 'all'
                ? t('home.allCategories')
                : value === 'favorites'
                  ? t('home.favorite')
                  : t(`home.categories.${value}`);
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={active}
                className="lt-category-pill"
                data-active={active}
                onClick={() => { setCategory(value); setShowAll(false); }}
              >
                {value === 'favorites' && <StarFilled style={{ fontSize: 11 }} />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="lt-character-grid">
        {visible.map((c) => (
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

      {!showAll && !query && sorted.length > INITIAL_PAGE_SIZE && (
        <div className="lt-registry-more">
          <Button onClick={() => setShowAll(true)}>
            {t('common.showAll', { count: sorted.length })}
          </Button>
        </div>
      )}

      {filtered.length === 0 && (
        <div className="lt-registry-empty">
          <p>{t(canCreateFromSearch ? 'home.noMatch' : 'home.noFilterMatch')}</p>
          {canCreateFromSearch ? (
            <Button type="primary" className="lt-main-action" onClick={handleSearchSubmit}>
              {t('home.startChat')} — {search.trim()}
            </Button>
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
