import { useLangPath } from '../hooks/useLangPath';
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Spin } from 'antd';
import { ArrowRightOutlined } from '@ant-design/icons';
import { MessageBubble } from '../components/MessageBubble';
import { Avatar } from '../components/Avatar';
import { presetCharacters } from '../characters/presets';
import { decompressFromBase64 } from '../utils/compress';
import { COLUMN } from '../utils/layout';
import { useSettingsStore } from '../stores/settings';

interface SharedMessage {
  role: 'user' | 'character';
  characterId?: string;
  content: string;
}

interface SharedData {
  title?: string;
  characters: string[];
  messages: SharedMessage[];
}

/**
 * Parse + validate a decoded share payload. The payload comes from a URL and is
 * fully third-party-controlled, so a successful JSON.parse guarantees nothing
 * about shape. `messages`/`characters` must be arrays (render maps over them),
 * and `title` must be a string — it flows unguarded into a React child
 * (`displayTitle`), and a non-string (e.g. `{}`) throws "Objects are not valid
 * as a React child", crashing the whole view instead of showing the graceful
 * malformed-link fallback. Non-string titles are dropped, not rejected, so an
 * otherwise-renderable payload still displays (falling back to the char names).
 */
export function parseSharedPayload(json: string): SharedData {
  const obj = JSON.parse(json);
  if (!Array.isArray(obj?.messages) || !Array.isArray(obj?.characters)) {
    throw new Error('Malformed share payload');
  }
  return {
    title: typeof obj.title === 'string' ? obj.title : undefined,
    characters: obj.characters.filter((id: unknown) => typeof id === 'string'),
    messages: obj.messages.filter((msg: Partial<SharedMessage> | null) =>
      msg && (msg.role === 'user' || msg.role === 'character') && typeof msg.content === 'string' &&
      (msg.characterId === undefined || typeof msg.characterId === 'string'),
    ),
  };
}

export function SharedView() {
  const { data } = useParams<{ data: string }>();
  const { t } = useTranslation();
  const lp = useLangPath();
  const [shared, setShared] = useState<SharedData | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!data) return;
    setShared(null);
    setError(false);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const reject = () => {
      if (!controller.signal.aborted) setError(true);
    };

    // Successful JSON.parse doesn't guarantee a well-formed payload (old or
    // tampered links). Validate the shape so render-time .map()/children can't throw.
    const accept = (json: string) => {
      if (!controller.signal.aborted) setShared(parseSharedPayload(json));
    };

    if (data.startsWith('s:')) {
      const parts = data.slice(2).split(':');
      let proxy = useSettingsStore.getState().corsProxy;
      try { if (parts.length >= 2) proxy = atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')); } catch { /* use default */ }
      // Old links may carry a trailing-slash proxy in the tag — "proxy.com//s/id" 400s.
      proxy = proxy.replace(/\/+$/, '');
      const id = parts.length >= 2 ? parts[1] : parts[0];
      fetch(`${proxy}/s/${id}`, { signal: controller.signal })
        .then((res) => { if (!res.ok) throw new Error('Not found'); return res.text(); })
        .then((base64) => decompressFromBase64(base64))
        .then(accept)
        .catch(reject);
      return cancel;
    }

    decompressFromBase64(data)
      .then(accept)
      .catch(reject);
    return cancel;
  }, [data]);

  const startOwn = (
    <Link className="lt-public-cta" to={lp('/chat')}>
      {t('shared.startOwn')}
      <ArrowRightOutlined className="rtl:-scale-x-100" />
    </Link>
  );

  if (error) {
    return (
      <div className="lt-public-state">
        <h1>{t('shared.title')}</h1>
        <p role="alert">{t('common.error', { message: t('shared.invalidLink') })}</p>
        {startOwn}
      </div>
    );
  }

  if (!shared) {
    return (
      <div className="lt-public-state" aria-busy="true">
        <Spin aria-label={t('shared.title')} />
      </div>
    );
  }

  const characters = shared.characters
    .map((id) => presetCharacters.find((c) => c.id === id))
    .filter(Boolean) as NonNullable<ReturnType<typeof presetCharacters.find>>[];

  const isMulti = shared.characters.length > 1;

  const displayTitle = shared.title
    || characters.map((c) => t(`characters.${c.id}.name`)).join(', ')
    || t('shared.title');

  let round = 1;

  return (
    <div className="lt-public-scroll">
      <article className="lt-public-document lt-column" style={COLUMN}>
        <header className="lt-public-header">
          {displayTitle !== t('shared.title') && <p>{t('shared.title')}</p>}
          <h1>{displayTitle}</h1>
          {characters.length > 0 && (
            <ul className="lt-public-panelists">
              {characters.map((char, index) => (
                <li key={`${char.id}-${index}`}>
                  <span aria-hidden="true"><Avatar emoji={char.avatar} color={char.color} size="xs" /></span>
                  {t(`characters.${char.id}.name`)}
                </li>
              ))}
            </ul>
          )}
        </header>
        {shared.messages.map((msg, idx) => {
          const msgChar = msg.characterId ? presetCharacters.find((c) => c.id === msg.characterId) : undefined;
          const prev = shared.messages[idx - 1];
          const opensRound = isMulti && msg.role === 'character' && typeof msg.characterId === 'string' && !msg.characterId.startsWith('__') &&
            (!prev || prev.role === 'user' || prev.characterId === '__moderator__' || prev.characterId === '__focus__');
          if (msg.characterId === '__moderator__') round++;
          if (msg.characterId === '__focus__') {
            return (
              <section key={idx} className="lt-focus-card">
                <div className="lt-focus-heading"><h2>{t('roundtable.focus')}</h2></div>
                <p>{msg.content}</p>
              </section>
            );
          }
          return (
            <div key={idx}>
              {opensRound && <h2 className="lt-round-marker">{t('roundtable.roundLabel', { n: round })}</h2>}
              <MessageBubble
                content={msg.content}
                isUser={msg.role === 'user'}
                avatar={msgChar?.avatar}
                color={msgChar?.color}
                name={msgChar ? t(`characters.${msgChar.id}.name`) : undefined}
                era={isMulti && msgChar ? t(`characters.${msgChar.id}.era`) : undefined}
                dropCap={!!opensRound && !!msgChar}
                isModerator={msg.characterId === '__moderator__'}
              />
            </div>
          );
        })}
        <footer className="lt-public-footer">{startOwn}</footer>
      </article>
    </div>
  );
}
