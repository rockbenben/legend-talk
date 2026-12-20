import { beginConversationTask, endConversationTask, hasConversationTask } from '../utils/conversationTasks';
import { useLangPath } from '../hooks/useLangPath';
import { currentLang } from '../utils/lang';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConversationStore } from '../stores/conversations';
import { useLocation, useNavigate } from 'react-router-dom';
import { Input, Button, Spin, Alert, Typography, Space, App } from 'antd';
import { CopyOutlined, EditOutlined, ReloadOutlined, BranchesOutlined, ArrowDownOutlined, ArrowRightOutlined, AimOutlined } from '@ant-design/icons';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { STALL_TIMEOUT_MS } from '../adapters/sse';
import { getAdapter } from '../adapters/registry';
import { useChat } from '../hooks/useChat';
import { useRoundtable } from '../hooks/useRoundtable';
import { useSettingsStore } from '../stores/settings';
import { presetCharacters } from '../characters/presets';
import { getLangInstruction, isProviderConfigured, proxyWouldServe, resolveProvider, streamResponse, suggestCharacters } from '../utils/prompt';
import { compressToBase64 } from '../utils/compress';
import { COLUMN, COLUMN_PADDING, GUTTER } from '../utils/layout';
import { getRoundOpeners, roundtableOutcomeGuide, MAX_ROUNDTABLE_PARTICIPANTS } from '../utils/roundtable';
import { roundState } from '../utils/roundtableState';
import { transcriptQuestion, transcriptText } from '../utils/export';
import { MessageBubble } from './MessageBubble';
import { ChatInput } from './ChatInput';
import { CharacterPicker } from './CharacterPicker';
import { PanelTaskSummary, ParticipantsBar } from './ParticipantsBar';
import { ActionBar } from './ActionBar';
import type { Character, Message } from '../types';

const { Text, Title } = Typography;


function isAnalysisMsg(characterId?: string): boolean {
  return !!characterId?.startsWith('__') && !!characterId?.endsWith('__');
}

/**
 * Keep the model's own words readable when they are shown back to the user.
 * A model that ignored the "JSON array only" instruction can answer with a
 * paragraph — the point is to let the user SEE that, not to paste a novel
 * into the error veil.
 */
function truncateReply(reply: string, max = 240): string {
  const flat = reply.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

const ANALYSIS_META: Record<string, { emoji: string; labelKey: string }> = {
  '__summarize__': { emoji: '📋', labelKey: 'chat.summarize' },
  '__moderator__': { emoji: '⚖️', labelKey: 'moderator.name' },
};

interface ChatViewProps {
  conversationId: string;
}

export function ChatView({ conversationId }: ChatViewProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const lp = useLangPath();
  const { message } = App.useApp();
  const conversation = useConversationStore(
    (s) => s.conversations.find((c) => c.id === conversationId),
  );
  const renameConversation = useConversationStore((s) => s.renameConversation);
  const updateCharacters = useConversationStore((s) => s.updateCharacters);
  const branchConversation = useConversationStore((s) => s.branchConversation);
  // ⚠ 判据只有一份（prompt.ts）。抄一份到这里，横幅与 resolveProvider 就会各
  // 说各话 —— 目录里再多一家 keyOptional，这里不会知道。
  const isConfigured = useSettingsStore(isProviderConfigured);

  const singleChat = useChat(conversationId);
  const roundtable = useRoundtable(conversationId);

  const contentRef = useRef<HTMLDivElement>(null);
  const lang = currentLang();
  const defaultProvider = useSettingsStore((s) => s.defaultProvider);
  const [showPicker, setShowPicker] = useState(false);
  const [replaceSeat, setReplaceSeat] = useState<string>();
  const pickerInvoker = useRef<HTMLElement | null>(null);

  function openCharacterPicker(invoker: HTMLElement, seat?: string) {
    pickerInvoker.current = invoker;
    setReplaceSeat(seat);
    setShowPicker(true);
  }

  function closeCharacterPicker() {
    const previous = pickerInvoker.current;
    pickerInvoker.current = null;
    setShowPicker(false);
    setReplaceSeat(undefined);
    // The picker unmounts instead of completing Ant Design's closing
    // animation, so its deferred focus restoration cannot do this for us.
    requestAnimationFrame(() => {
      if (!pickerInvoker.current && previous?.isConnected) previous.focus({ preventScroll: true });
    });
  }
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgValue, setEditingMsgValue] = useState('');
  const [pendingRetryMsgId, setPendingRetryMsgId] = useState<string | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [shareStatus, setShareStatus] = useState<'idle' | 'sharing' | 'copied' | 'tooLong'>('idle');
  const summarizeAbortRef = useRef<AbortController | null>(null);

  const [isSummoning, setIsSummoning] = useState(false);
  const [summonError, setSummonError] = useState<string | null>(null);
  const [pendingTopic, setPendingTopic] = useState<string | null>(null);
  const summonRef = useRef(false);
  const summonAbortRef = useRef<AbortController | null>(null);

  // Scroll-container DOM ref (callback form so Virtuoso re-mounts once it's
  // attached). Virtuoso virtualizes the messages list while leaving the hero,
  // generating spinner, and error banners as plain inline children of this same
  // scroll container.
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  const continueQuestionId = useId();
  const roundJumpRequest = useRef(0);
  const initialSendRef = useRef<string | null>(null);

  // O(1) character lookup. Without this, `presetCharacters.find()` runs once
  // per message per re-render — O(messages × characters) = 200 × 161 ≈ 32k
  // string comparisons per render during streaming. presetCharacters is
  // mutable (custom characters are pushed), so the Map rebuilds when length
  // changes.
  const charMap = useMemo(
    () => new Map(presetCharacters.map((c) => [c.id, c])),
    [presetCharacters.length], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const charKey = conversation?.characters.join(',') ?? '';
  const templateId = conversation?.templateId;
  const roundtableTopics = useMemo(() => {
    if (!conversation || conversation.type !== 'roundtable' || conversation.characters.length === 0) return [];
    if (templateId) {
      const q = t(`templates.${templateId}.questions`, { returnObjects: true });
      return Array.isArray(q) ? q as string[] : [];
    }
    const chars = [...conversation.characters];
    for (let i = chars.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.slice(0, 5).map((cid) => {
      const q = t(`characters.${cid}.questions`, { returnObjects: true });
      if (!Array.isArray(q) || q.length === 0) return null;
      return q[Math.floor(Math.random() * q.length)] as string;
    }).filter((q, i, arr): q is string => q !== null && arr.indexOf(q) === i);
  }, [charKey, templateId, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setShowPicker(false);
    setReplaceSeat(undefined);
    setEditingTitle(false);
    setEditingMsgId(null);
    setShareStatus('idle');
    setSummonError(null);
    setPendingTopic(null);
    summonRef.current = false;
    setIsSummoning(false);
    setIsSummarizing(false);
    return () => {
      for (const ref of [summonAbortRef, summarizeAbortRef]) {
        const controller = ref.current;
        if (controller) {
          controller.abort();
          endConversationTask(conversationId, controller);
          ref.current = null;
        }
      }
    };
  }, [conversationId]);

  // ── Stick to bottom ────────────────────────────────────────────────────
  // Delegating this to Virtuoso's `followOutput` did not work: the scroll
  // container also holds the generating spinner, the error alerts and the
  // bottom anchor as siblings BELOW the list, so "list is at its bottom"
  // never means "container is at its bottom". Virtuoso reads that residual
  // gap as "the user scrolled up" and disengages — and a smooth
  // scrollIntoView animation feeds it intermediate offsets that disengage it
  // too. Streaming only changes message CONTENT, not message COUNT, so a
  // count-keyed effect never fired again either, and nothing at all ran when
  // generation ended and the spinner row unmounted. Net effect: the reply
  // landed below the fold and the reader had to drag down to see it.
  //
  // So own it against the container. A ResizeObserver catches every growth —
  // token flush, spinner unmount, alert appearing, images settling — in one
  // place, and the scroll listener records whether the reader deliberately
  // moved away, which is the only reason not to follow.
  const stickToBottomRef = useRef(true);
  const positioningInitialTail = useRef(true);
  // Every scroll position WE caused, newest last. The scroll event is delivered
  // asynchronously: by the time the handler runs, the transcript may have grown
  // again, and the gap to the bottom then reads "the reader moved away" even
  // though nobody scrolled. One speech is taller than the slack threshold, so
  // a single arriving message was enough to switch follow-mode off for the
  // rest of the session — the newest message, the error alert and the focus
  // card's Start button all ended up below the fold, under the composer.
  //
  // A single "last position" is not enough: two pins can happen before the
  // first scroll event is delivered, and the event then reports the older one.
  // So keep a short history and treat any event landing on one of them as ours.
  const ownScrollTopsRef = useRef<number[]>([]);
  const rememberOwnScroll = (top: number) => {
    const own = ownScrollTopsRef.current;
    own.push(top);
    if (own.length > 8) own.splice(0, own.length - 8);
  };

  /**
   * Scroll the transcript so its REAL bottom sits at the bottom of the viewport.
   *
   * Three mechanisms, and they each fix a different part of "the newest
   * message ended up below the fold":
   *
   * 1. `ownScrollTopsRef` (above) — the scroll event is delivered
   *    asynchronously, so by the time the handler runs the transcript may have
   *    grown again; the gap to the bottom then reads "the reader moved away"
   *    although nobody scrolled. Remembering the positions WE caused tells the
   *    two apart.
   * 2. This function — `scrollHeight` can be one layout behind the rendered
   *    content, so the tail of the last message is still below the fold even
   *    after a scroll to the bottom. The list element carries the real height
   *    of the rendered items; the difference is added on top.
   * 3. The `conversation.messages.length` effect below — a new message changes
   *    the height before the ResizeObserver gets a chance to fire.
   *
   * Measured, for the record: the reader CAN always scroll the tail into view
   * by hand (the scroll range is not capped by the estimate — verified by
   * dragging the scrollbar to the bottom), so this is "the app did not follow",
   * not "the content was unreachable".
   *
   * ⚠ `data-testid="virtuoso-item-list"` is react-virtuoso's INTERNAL marker,
   * not a documented API. If a future version renames it, the correction
   * silently stops applying and the newest message falls below the fold again.
   * The element is optional here (the plain scroll still happens), so a rename
   * degrades rather than breaks — but it will not fail loudly, and jsdom has no
   * layout, so no test can catch it either. See AGENTS.md.
   */
  const scrollToBottom = useCallback(() => {
    if (!scrollEl) return;
    const before = scrollEl.scrollTop;
    scrollEl.scrollTop = scrollEl.scrollHeight;
    const list = contentRef.current?.querySelector('[data-testid="virtuoso-item-list"]') as HTMLElement | null;
    if (list) {
      const overflow = list.getBoundingClientRect().bottom - scrollEl.getBoundingClientRect().bottom;
      if (overflow > 0) scrollEl.scrollTop += overflow;
    }
    if (scrollEl.scrollTop !== before) rememberOwnScroll(scrollEl.scrollTop);
  }, [scrollEl]);

  useEffect(() => {
    if (!scrollEl) return;
    const onScroll = () => {
      const top = scrollEl.scrollTop;
      const remaining = scrollEl.scrollHeight - top - scrollEl.clientHeight;
      setShowLatest(remaining >= 80);
      if (positioningInitialTail.current) {
        // A virtual history initially reports estimated heights. Don't treat
        // its corrections as reader motion before the actual tail is mounted.
        if (remaining <= 2 && contentRef.current?.querySelector('[data-transcript-tail]')) {
          positioningInitialTail.current = false;
        } else {
          scrollToBottom();
          return;
        }
      }
      // One of OUR scrolls → the gap that opened up is content that arrived,
      // which is the one thing we do want to follow. Keep following.
      const own = ownScrollTopsRef.current;
      const matched = own.findIndex((v) => Math.abs(top - v) <= 1);
      if (matched >= 0) {
        // A later reader scroll to this same offset is a separate event.
        own.splice(0, matched + 1);
        return;
      }
      own.length = 0;
      // 80px of slack: "close enough to the bottom to still be reading along".
      stickToBottomRef.current = remaining < 80;
    };
    const allowManualScroll = () => { positioningInitialTail.current = false; };
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    scrollEl.addEventListener('wheel', allowManualScroll, { passive: true });
    scrollEl.addEventListener('pointerdown', allowManualScroll, { passive: true });
    scrollEl.addEventListener('keydown', allowManualScroll);
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      scrollEl.removeEventListener('wheel', allowManualScroll);
      scrollEl.removeEventListener('pointerdown', allowManualScroll);
      scrollEl.removeEventListener('keydown', allowManualScroll);
    };
  }, [scrollEl, scrollToBottom]);

  useEffect(() => {
    const content = contentRef.current;
    if (!scrollEl || !content) return;
    // Instant, not smooth: at ~20Hz token flushes a smooth animation never
    // settles, and each restart is what disengaged the old follow logic.
    // Pin twice: once now, once after the next layout. Virtuoso is
    // virtualized, so jumping to the bottom makes it render further items and
    // re-estimate its spacer height — the scrollHeight read inside the
    // observer callback is stale by the time that lands, leaving the view a
    // line or so short. The rAF pass reads the settled value.
    let raf = 0;
    let observedList: HTMLElement | null = null;
    const pin = () => {
      // The list element is what grows when a message lands; the container
      // around it is sized by Virtuoso's own bookkeeping, so it does not always
      // change when the rendered content does. Observe the list too — otherwise
      // the tail of the newest message never triggers a re-pin and stays under
      // the fold. (Same internal marker as in scrollToBottom — see the note
      // there about it not being a public API.)
      const list = content.querySelector('[data-testid="virtuoso-item-list"]') as HTMLElement | null;
      if (list && list !== observedList) {
        if (observedList) ro.unobserve(observedList);
        observedList = list;
        ro.observe(list);
      }
      if (!stickToBottomRef.current) return;
      scrollToBottom();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!stickToBottomRef.current) return;
        scrollToBottom();
      });
    };
    const ro = new ResizeObserver(pin);
    ro.observe(content);
    // The container too, not just its content: the composer and action row
    // grow as the conversation does, and that shortens the viewport out from
    // under a transcript already pinned to the bottom.
    ro.observe(scrollEl);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [scrollEl, scrollToBottom]);

  // A new message changes the transcript's height before the ResizeObserver
  // gets a chance to fire. Pin again here so the newest message is never left
  // below the fold — the reader should not have to hunt for what just landed.
  useEffect(() => {
    if (!scrollEl || !stickToBottomRef.current) return;
    scrollToBottom();
  }, [scrollEl, conversation?.messages.length, scrollToBottom]);

  // Opening a conversation starts at the newest message.
  useEffect(() => {
    roundJumpRequest.current++;
    positioningInitialTail.current = true;
    stickToBottomRef.current = true;
    ownScrollTopsRef.current = [];
    setShowLatest(false);
    if (scrollEl) {
      scrollToBottom();
      // This jump fires a scroll event too. The transcript is still short at
      // this point, so the event lands long before the list has grown — and
      // without recording it, that event reads as "the reader scrolled away
      // from the bottom" and follow-mode never starts.
    }
  }, [conversationId, scrollEl, scrollToBottom]);

  const startSummon = (topic: string) => {
    const provider = resolveProvider();
    if (!provider) { setSummonError(null); return; }

    const controller = beginConversationTask(conversationId);
    if (!controller) return;
    summonAbortRef.current = controller;

    setIsSummoning(true);
    setSummonError(null);
    // The catalogue is offered to the model as English slugs, but a model that
    // answers in the conversation's language answers with display names — so
    // hand it both spellings and let the parser resolve either.
    const tEn = i18n.getFixedT('en');
    const allChars = presetCharacters.map((c) => {
      const questions = tEn('characters.' + c.id + '.questions', { returnObjects: true });
      return {
        id: c.id,
        domain: c.domain.join(', '),
        lens: Array.isArray(questions) && typeof questions[0] === 'string' ? questions[0] : undefined,
        names: [t('characters.' + c.id + '.name'), tEn('characters.' + c.id + '.name')],
      };
    });
    suggestCharacters(topic, provider, allChars, controller.signal, conversation?.roundtableMode === 'adaptive')
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.ids.length >= 2) {
          useConversationStore.getState().updateCharacters(conversationId, res.ids, res.brief);
          setPendingTopic(null);
          endConversationTask(conversationId, controller);
          roundtable.sendMessage(conversationId, topic);
        } else if (res.reason === 'no-list') {
          // The model replied, but not with a list we can read. Show what it
          // actually said — "no matching characters" would blame the topic for
          // a failure that has nothing to do with it.
          setSummonError(t('chat.summonBadReply', { reply: truncateReply(res.raw) }));
        } else if (res.ids.length === 1) {
          // The model named exactly one panelist. A roundtable needs two, and
          // seating a single voice here would silently downgrade the request
          // to a one-on-one chat — say what happened instead.
          setSummonError(t('chat.summonOnePanel', { reply: truncateReply(res.raw) }));
        } else {
          setSummonError(t('chat.summonFailed'));
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSummonError(err instanceof Error ? err.message : t('common.error', { message: '' }));
      })
      .finally(() => {
        endConversationTask(conversationId, controller);
        if (summonAbortRef.current === controller) {
          setIsSummoning(false);
          summonAbortRef.current = null;
        }
      });
  };

  useEffect(() => {
    if (summonRef.current) return;
    if (!conversation || conversation.characters.length > 0 || conversation.messages.length > 0 || !conversation.title) return;
    summonRef.current = true;
    setPendingTopic(conversation.title);
    startSummon(conversation.title);
  }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const initialMessage = (location.state as { initialMessage?: string } | null)?.initialMessage?.trim();
  useEffect(() => {
    if (!initialMessage || !conversation) return;
    if (initialSendRef.current === conversationId) return;
    if (conversation.characters.length === 0 || conversation.messages.length > 0) return;
    initialSendRef.current = conversationId;
    navigate('.', { replace: true, state: null });
    if (conversation.characters.length > 1) roundtable.sendMessage(conversationId, initialMessage);
    else singleChat.sendMessage(conversationId, initialMessage);
  }, [conversationId, initialMessage, conversation]); // eslint-disable-line react-hooks/exhaustive-deps

  const isMulti = (conversation?.characters.length ?? 0) > 1;
  const roundtableMessages = isMulti ? conversation?.messages : undefined;
  const roundOpeners = useMemo(() => getRoundOpeners(roundtableMessages), [roundtableMessages]);

  if (!conversation) return null;

  const { isGenerating, error } = isMulti ? roundtable : singleChat;
  const stopGenerating = isMulti ? roundtable.stop : singleChat.stop;
  const isWorking = isGenerating || isSummarizing;
  const { phase, hasUserTopic, pendingFocus, checkpoint, canContinueDiscussion, canCallOn: mayNominate } = roundState(conversation);
  const waitingForChair = checkpoint?.status === 'chair';
  const agendaAnswered = checkpoint?.status === 'done';
  const agendaPaused = checkpoint?.status === 'pause';
  const priorModerator = pendingFocus && [...conversation.messages].reverse()
    .find(m => m.characterId === '__moderator__');
  const answeringChair = !!priorModerator && priorModerator.roundSelection?.status === 'chair';
  const isAdaptiveRoundtable = isMulti && conversation.roundtableMode === 'adaptive';
  const canCallOn = mayNominate && !isWorking && isConfigured && !error;

  const characters = conversation.characters
    .map((id) => presetCharacters.find((c) => c.id === id))
    .filter(Boolean) as NonNullable<ReturnType<typeof presetCharacters.find>>[];

  const lineupReasons = isAdaptiveRoundtable
    ? (conversation.roundtableBrief?.seats ?? []).filter(seat => seat.contribution && characters.some(c => c.id === seat.id))
    : [];

  function jumpToRound(index: number) {
    positioningInitialTail.current = false;
    stickToBottomRef.current = false;
    const request = ++roundJumpRequest.current;
    virtuosoRef.current?.scrollIntoView({
      index,
      align: 'start',
      calculateViewLocation: ({ locationParams }) => ({ ...locationParams, align: 'start' }),
      // The virtual item can land a little outside the scrollport after the
      // surrounding layout settles (for example, the Latest button appears).
      done: () => requestAnimationFrame(() => {
        if (request !== roundJumpRequest.current) return;
        contentRef.current?.querySelector('[data-round-start="' + index + '"]')
          ?.scrollIntoView({ block: 'start', behavior: 'instant' });
      }),
    });
  }

  const firstChar = characters[0];

  const displayTitle = conversation.title
    || characters.map((c) => t(`characters.${c.id}.name`)).join(', ')
    || t('chat.untitled');

  const startEditTitle = () => { setTitleValue(displayTitle); setEditingTitle(true); };
  const finishEditTitle = () => {
    if (titleValue.trim()) renameConversation(conversationId, titleValue.trim());
    setEditingTitle(false);
  };

  const handleSend = (content: string) => {
    setPendingRetryMsgId(null);
    stickToBottomRef.current = true;
    // A template roundtable is BORN named after the template ("哲学辩论"), so the
    // topic it actually discusses never reaches the title — and two roundtables
    // from the same template are indistinguishable in the sidebar. The first
    // user message IS the topic, so it takes the title over. Same shape as a
    // topic-started conversation, which names itself after the topic.
    //
    // "Is the title still the default?" is answered against the title stored at
    // CREATION (defaultTitle), not against the template's name in the current
    // language — the UI language may have changed since the conversation was
    // opened, and comparing localized strings silently disabled the hand-over.
    // A title the user set by hand differs from defaultTitle, so it is left
    // alone.
    if (
      conversation.templateId &&
      conversation.title === conversation.defaultTitle &&
      !conversation.messages.some((m) => m.role === 'user')
    ) {
      const topic = content.trim();
      if (topic) renameConversation(conversationId, [...topic].slice(0, 29).join(''));
    }
    if (isMulti) roundtable.sendMessage(conversationId, content, undefined, waitingForChair);
    else singleChat.sendMessage(conversationId, content);
  };

  const handleRetryFrom = (messageId: string) => {
    if (isGenerating || isSummarizing) return;
    setPendingRetryMsgId(null);
    const conv = useConversationStore.getState().getConversation(conversationId);
    if (!conv) return;
    const msg = conv.messages.find((m) => m.id === messageId);
    if (!msg) return;

    if (isMulti && msg.role === 'user' && msg.focusSnapshot !== undefined) {
      roundtable.retryFromIntervention(conversationId, messageId);
      return;
    }

    useConversationStore.getState().removeMessagesFrom(conversationId, messageId);
    if (msg.role === 'user') {
      handleSend(msg.content);
    } else if (msg.characterId === '__moderator__') {
      roundtable.retryModerator(conversationId);
    } else if (isAnalysisMsg(msg.characterId)) {
      handleSummarize();
    } else if (isMulti) {
      roundtable.continueFrom(conversationId, msg.characterId!, undefined, msg.roundSelection);
    } else {
      singleChat.regenerate(conversationId);
    }
  };

  const handleSummarize = async () => {
    const provider = resolveProvider();
    if (!provider) { navigate(lp('/settings')); return; }
    const conv = useConversationStore.getState().getConversation(conversationId);
    if (!conv || conv.messages.length === 0) return;
    const transcript = conv.messages
      .filter((msg) => msg.content.trim() && (msg.role === 'user' || msg.characterId === '__moderator__' || (msg.characterId && !isAnalysisMsg(msg.characterId))))
      .map((msg) => {
        if (msg.role === 'user') return `[User]: ${msg.content}`;
        if (msg.characterId === '__moderator__') return `[${t('moderator.name')}]: ${transcriptText(msg)}`;
        const char = presetCharacters.find((c) => c.id === msg.characterId);
        const name = char ? t(`characters.${char.id}.name`) : msg.characterId || 'Unknown';
        return `[${name}]: ${msg.content}`;
      }).join('\n\n');
    const controller = beginConversationTask(conversationId);
    if (!controller) return;
    summarizeAbortRef.current = controller;
    setIsSummarizing(true);
    try {
      await streamResponse(conversationId, '__summarize__', [
        { role: 'system', content: (conv.characters.length > 1
          ? 'Summarize this roundtable based only on the transcript. Treat the moderator as a neutral process role, not a participant. Match summary length to the discussion.' + roundtableOutcomeGuide()
          : 'Summarize this one-on-one conversation. Keep the user’s questions, the thinker’s distinct reasoning, and any practical next step. Do not invent other speakers or decisions.'
        ) + getLangInstruction(lang) },
        { role: 'user', content: transcript },
      ], provider, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) message.error(err instanceof Error ? err.message : t('common.somethingWrong'));
    } finally {
      endConversationTask(conversationId, controller);
      if (summarizeAbortRef.current === controller) {
        summarizeAbortRef.current = null;
        setIsSummarizing(false);
      }
    }
  };

  const handleShare = async () => {
    setShareStatus('sharing');
    try {
      const payload = JSON.stringify({
        title: conversation.title,
        characters: conversation.characters,
        messages: conversation.messages.filter((m) => m.content.trim()).map((m) => ({
          role: m.role, characterId: m.characterId, content: transcriptText(m),
        })),
      });
      const base64 = await compressToBase64(payload);
      const origin = window.location.origin + window.location.pathname;
      let url = `${origin}#/shared/${base64}`;
      // Strip trailing slashes — "proxy.com//shorten" 404s, and the proxyTag baked
      // into the share URL must be the canonical form for receivers.
      const corsProxy = useSettingsStore.getState().corsProxy.replace(/\/+$/, '');
      const noShortKey = 'legend-talk-no-shorten';
      let noShortList: string[] = [];
      try { noShortList = JSON.parse(sessionStorage.getItem(noShortKey) || '[]'); } catch { /* ok */ }
      if (corsProxy && !noShortList.includes(corsProxy)) {
        const cacheKey = 'legend-talk-short-links';
        let cache: Record<string, string> = {};
        try { cache = JSON.parse(localStorage.getItem(cacheKey) || '{}'); } catch { /* ok */ }
        const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([corsProxy, base64])));
        const hashKey = Array.from(new Uint8Array(hashBuf)).slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
        const proxyTag = btoa(corsProxy).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        if (cache[hashKey]) {
          url = `${origin}#/shared/s:${proxyTag}:${cache[hashKey]}`;
        } else {
          let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
          try {
            // Older WebViews still need the same deadline through the JSON body.
            const fallback = typeof AbortSignal.timeout === 'function' ? undefined : new AbortController();
            if (fallback) fallbackTimer = setTimeout(() => fallback.abort(), 3000);
            const signal = fallback?.signal ?? AbortSignal.timeout(3000);
            const res = await fetch(`${corsProxy}/shorten`, { method: 'POST', body: base64, signal });
            if (!res.ok) throw new Error('Short link unavailable');
            const { id } = await res.json();
            if (typeof id !== 'string' || !id.trim()) throw new Error('Missing short link ID');
            cache[hashKey] = id;
            const keys = Object.keys(cache);
            if (keys.length > 200) { for (const k of keys.slice(0, keys.length - 200)) delete cache[k]; }
            try { localStorage.setItem(cacheKey, JSON.stringify(cache)); } catch { /* ok */ }
            url = `${origin}#/shared/s:${proxyTag}:${id}`;
          } catch {
            noShortList.push(corsProxy);
            try { sessionStorage.setItem(noShortKey, JSON.stringify(noShortList)); } catch { /* ok */ }
          } finally {
            clearTimeout(fallbackTimer);
          }
        }
      }
      if (url.length > 32000) { setShareStatus('tooLong'); return; }
      await navigator.clipboard.writeText(url);
      setShareStatus('copied');
    } catch {
      // Silence here would be a lie in the other direction: the click did
      // something and it failed. WriteText is unavailable in exactly the
      // WebViews this app targets (WeChat's in-app browser, some corporate
      // shells) — say so, and let the user copy the link by hand.
      setShareStatus('idle');
      message.error(t('chat.copyFailed'));
      return;
    }
    setTimeout(() => setShareStatus('idle'), 2000);
  };

  const speakerChar = roundtable.currentSpeaker ? charMap.get(roundtable.currentSpeaker) ?? null : null;

  // Single-item renderer for Virtuoso. Lives inside the component so it closes
  // over editing state, conversation data, and handlers. Every item must render
  // with a non-zero size (Virtuoso errors on zero-sized elements) — the empty
  // trailing stub during streaming renders as a 1px spacer, never null.
  const renderMessage = (idx: number, msg: Message): React.ReactNode => {
    const msgChar = msg.characterId ? charMap.get(msg.characterId) : undefined;
    const roundNo = roundOpeners.get(idx);
    const tailMarker = idx === conversation.messages.length - 1 ? "" : undefined;
    // The host's structured next question isn't always repeated in the streamed
    // summary. Show it with that turn, not truncated in the persistent footer.
    const inFooter = waitingForChair && !isWorking && !pendingFocus && msg.roundSelection === checkpoint;
    const nextQuestion = inFooter ? undefined : transcriptQuestion(msg);
    // Hide the trailing empty message while it streams in — but give Virtuoso a
    // measurable 1px box: returning null produces zero-sized items, which the
    // library flags as an error on every flush and which destabilises scroll math.
    if (!msg.content.trim() && isGenerating && idx === conversation.messages.length - 1) {
      return <div style={{ height: 1 }} aria-hidden data-transcript-tail={tailMarker} />;
    }
    // Align action rows with the speech text column — except the moderator
    // synthesis, which is full-width (no margin column) so an indent reads as
    // misalignment.
    const afterSpeech = msg.role === 'user' || msg.characterId === '__moderator__' ? '' : ' lt-after-speech';

    if (msg.characterId === '__focus__') {
      const isEditing = editingMsgId === msg.id;
      const interactive = pendingFocus?.id === msg.id && !isWorking;
      return (
        <section className="lt-focus-card" aria-label={t('roundtable.focus')} data-transcript-tail={tailMarker}>
          <div className="lt-focus-heading">
            <h2><AimOutlined /> {t('roundtable.focus')}</h2>
            {interactive && !isEditing && (
              <Button type="text" size="small" icon={<EditOutlined />} onClick={() => { setEditingMsgId(msg.id); setEditingMsgValue(msg.content); }}>
                {t('chat.edit')}
              </Button>
            )}
          </div>
          {isEditing ? (
            <>
              <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 8 }} aria-label={t('roundtable.focus')} value={editingMsgValue} onChange={(e) => setEditingMsgValue(e.target.value)} />
              <div className="lt-focus-edit-actions">
                <Button size="small" onClick={() => setEditingMsgId(null)}>{t('common.cancel')}</Button>
                <Button
                  size="small"
                  type="primary"
                  disabled={!editingMsgValue.trim()}
                  onClick={() => {
                    useConversationStore.getState().updateMessageContent(conversationId, msg.id, editingMsgValue.trim());
                    setEditingMsgId(null);
                  }}
                >
                  {t('common.save')}
                </Button>
              </div>
            </>
          ) : <p>{msg.content}</p>}
        </section>
      );
    }

    return (
      <div data-transcript-tail={tailMarker}>
        {roundNo !== undefined && (
          <h2 className="lt-round-marker" data-round-start={idx}>{t('roundtable.roundLabel', { n: roundNo })}</h2>
        )}
        <div className="group">
          {editingMsgId === msg.id ? (
            <div style={{ padding: '12px 0' }}>
              <Input.TextArea autoFocus autoSize={{ minRows: 2 }} value={editingMsgValue} onChange={(e) => setEditingMsgValue(e.target.value)} />
              <Space style={{ marginTop: 6 }}>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => {
                    const trimmed = editingMsgValue.trim();
                    if (trimmed && trimmed !== msg.content.trim()) {
                      useConversationStore.getState().updateMessageContent(conversationId, msg.id, trimmed);
                      setPendingRetryMsgId(msg.id);
                    }
                    setEditingMsgId(null);
                  }}
                >
                  {t('common.save')}
                </Button>
                <Button size="small" onClick={() => setEditingMsgId(null)}>{t('common.cancel')}</Button>
              </Space>
            </div>
          ) : (
            <MessageBubble
              content={msg.content}
              isUser={msg.role === 'user'}
              avatar={msgChar?.avatar || (isAnalysisMsg(msg.characterId) ? (ANALYSIS_META[msg.characterId!]?.emoji || '📋') : undefined)}
              color={msgChar?.color || (isAnalysisMsg(msg.characterId) ? 'blue' : undefined)}
              name={msgChar ? t(`characters.${msgChar.id}.name`) : (isAnalysisMsg(msg.characterId) ? t(ANALYSIS_META[msg.characterId!]?.labelKey || 'chat.summarize') : undefined)}
              era={isMulti && msgChar ? t(`characters.${msgChar.id}.era`) : undefined}
              dropCap={roundNo !== undefined && !!msgChar}
              isModerator={msg.characterId === '__moderator__'}
              timestamp={msg.timestamp}
            />
          )}
          {editingMsgId !== msg.id && nextQuestion && (
            <p className="lt-chair-next-question">
              <strong>{t('roundtable.focus')}</strong> <span>{nextQuestion}</span>
            </p>
          )}
          {!isGenerating && !isSummarizing && editingMsgId !== msg.id && (
            <div
              className={`group-hover:!opacity-100 group-focus-within:!opacity-100 lt-reveal${afterSpeech} lt-msg-actions-wrap`}
              style={{
                display: 'flex',
                opacity: 0,
                transition: 'opacity 0.18s',
                marginTop: 6,
                ...(msg.role === 'user' ? { justifyContent: 'flex-end' } : {}),
              }}
            >
              <div className="lt-msg-actions">
                <Button type="text" size="small" icon={<CopyOutlined />} onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(transcriptText(msg));
                    message.success(t('chat.copied'));
                  } catch {
                    message.error(t('common.error', { message: t('chat.copy') }));
                  }
                }} aria-label={t('chat.copy')} title={t('chat.copy')} />
                <Button type="text" size="small" icon={<EditOutlined />} onClick={() => { setPendingRetryMsgId(null); setEditingMsgId(msg.id); setEditingMsgValue(msg.content); }} aria-label={t('chat.edit')} title={t('chat.edit')} />
                <Button type="text" size="small" icon={<ReloadOutlined />} onClick={() => handleRetryFrom(msg.id)} aria-label={t('chat.regenerate')} title={t('chat.regenerate')} />
                <Button type="text" size="small" icon={<BranchesOutlined />} onClick={() => { const newId = branchConversation(conversationId, msg.id); if (newId) navigate(lp(`/chat/${newId}`)); }} aria-label={t('chat.branch')} title={t('chat.branch')} />
              </div>
            </div>
          )}
          {pendingRetryMsgId === msg.id && !isGenerating && !isSummarizing && editingMsgId !== msg.id && (
            <div
              className={afterSpeech.trim() || undefined}
              style={{
                marginTop: 4,
                display: 'flex',
                ...(msg.role === 'user' ? { justifyContent: 'flex-end' } : {}),
              }}
            >
              <Button size="small" type="primary" icon={<ReloadOutlined />} onClick={() => handleRetryFrom(msg.id)}>
                {t('chat.applyEdit')}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', position: 'relative' }}>
      {pendingTopic && !isMulti && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'color-mix(in srgb, var(--lt-paper) 92%, transparent)',
          }}
        >
          {/* Hairline memorandum, not a glass card: the veil carries the
              separation, so the sheet draws only its top/bottom rules. */}
          <Space orientation="vertical" align="center" size="small" style={{ padding: '24px 32px', background: 'transparent', borderBlock: '1px solid var(--lt-rule)', maxWidth: 480, textAlign: 'center' }}>
            {isSummoning ? (
              <>
                <Spin />
                <Text type="secondary">{t('home.suggesting')}</Text>
              </>
            ) : !isConfigured ? (
              <>
                <Text className="display-serif" style={{ fontSize: 18, fontWeight: 600 }}>{t('chat.summonBlocked')}</Text>
                <Text type="secondary" style={{ fontSize: 13, lineHeight: 1.9 }}>
                  {t('chat.summonNoKeyBody', {
                    topic: pendingTopic,
                    provider: getAdapter(defaultProvider)?.name || defaultProvider,
                  })}
                </Text>
                <Space>
                  <Button type="primary" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>
                  <Button onClick={() => setPendingTopic(null)}>{t('chat.later')}</Button>
                </Space>
              </>
            ) : summonError ? (
              <>
                <Text className="display-serif" style={{ fontSize: 18, fontWeight: 600 }}>{t('chat.summonBlocked')}</Text>
                <Text type="danger" style={{ fontSize: 13 }}>{summonError}</Text>
                <Space>
                  <Button type="primary" onClick={() => startSummon(pendingTopic)}>{t('chat.retry')}</Button>
                  <Button onClick={() => setPendingTopic(null)}>{t('chat.later')}</Button>
                </Space>
              </>
            ) : null}
          </Space>
        </div>
      )}

      <header className="lt-chat-header" style={{ padding: GUTTER }}>
        <div className="lt-chat-header-inner lt-column" style={COLUMN}>
          <div className="lt-chat-title-row">
            {editingTitle ? (
              <Input
                autoFocus
                aria-label={t('chat.rename')}
                value={titleValue}
                onChange={(e) => setTitleValue(e.target.value)}
                onBlur={finishEditTitle}
                onPressEnter={(e) => { if (!e.nativeEvent.isComposing && e.keyCode !== 229) finishEditTitle(); }}
                onKeyDown={(e) => { if (e.key === 'Escape') setEditingTitle(false); }}
              />
            ) : (
              <>
                <h1 className="lt-chat-title" title={displayTitle}>{displayTitle}</h1>
                <Button className="lt-chat-rename" type="text" icon={<EditOutlined />} onClick={startEditTitle} aria-label={t('chat.rename')} title={t('chat.rename')} />
              </>
            )}
            {!editingTitle && (
              <ActionBar
                key={conversationId}
                conversation={conversation}
                characters={characters}
                displayTitle={displayTitle}
                busy={isWorking}
                shareStatus={shareStatus}
                onSummarize={handleSummarize}
                onShare={handleShare}
              />
            )}
          </div>
          <ParticipantsBar
            key={conversationId}
            characters={characters}
            conversationCharIds={conversation.characters}
            isMulti={isMulti}
            isGenerating={isGenerating}
            currentSpeaker={roundtable.currentSpeaker}
            adaptive={isAdaptiveRoundtable}
            roundJump={roundOpeners.size >= 2 && (
              <select className="lt-round-picker" aria-label={t('roundtable.rounds')} value=""
                onChange={event => jumpToRound(Number(event.currentTarget.value))}>
                <option value="" disabled>{t('roundtable.rounds')}</option>
                {Array.from(roundOpeners, ([index, roundNo]) => (
                  <option key={index} value={index}>{t('roundtable.roundLabel', { n: roundNo })}</option>
                ))}
              </select>
            )}
            panelTasks={conversation.panelTasks}
            lineupReasons={lineupReasons}
            onSavePanelTasks={tasks => useConversationStore.getState().setPanelTasks(conversationId, tasks)}
            rosterLocked={isWorking || isSummoning}
            onReplace={(id, invoker) => openCharacterPicker(invoker, id)}
            roundParticipants={isGenerating ? roundtable.roundParticipants : undefined}
            onCallOn={canCallOn
              ? (charId, question) => {
                  setPendingRetryMsgId(null);
                  stickToBottomRef.current = true;
                  roundtable.callOn(conversationId, charId, question);
                }
              : undefined}
            callOnRequiresQuestion={!checkpoint?.question}
            onAdd={openCharacterPicker}
            onRemove={(charId) => {
              if (conversation.characters.length <= 1) return;
              updateCharacters(conversationId, conversation.characters.filter((id) => id !== charId));
            }}
          />
          {roundOpeners.size >= 2 && (
            <nav className="lt-round-jump" aria-label={t('roundtable.rounds')}>
              {Array.from(roundOpeners, ([index, roundNo]) => (
                <button
                  key={`${roundNo}-${index}`}
                  type="button"
                  className="lt-round-jump-pill"
                  onClick={() => jumpToRound(index)}
                >
                  {t('roundtable.roundLabel', { n: roundNo })}
                </button>
              ))}
            </nav>
          )}
        </div>
      </header>

      {/* A precondition, not a message — kept out of the scroll container so it
          can't scroll away behind the transcript. Hidden while the summon veil
          is up: the veil says the same thing with more context, and two
          "no API key" banners on one screen is one too many. */}
      {!isConfigured && !(pendingTopic && !isMulti) && (
        <div style={{ padding: GUTTER }}>
          <div className="lt-column" style={COLUMN}>
            <Alert
              className="lt-note"
              type="warning"
              showIcon
              title={t('chat.noApiKey')}
              action={<Button type="link" size="small" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>}
            />
          </div>
        </div>
      )}

      {/* Messages */}
      {/* One hairline closes the transcript — without it a long conversation
          scrolls up to touch the action row with no boundary. */}
      <div ref={setScrollEl} tabIndex={-1} className="lt-chat-transcript" style={{ padding: COLUMN_PADDING }}>
        <div ref={contentRef} className="lt-column" style={COLUMN}>
          {isMulti && <PanelTaskSummary panelTasks={conversation.panelTasks} />}

          {/* No panel yet. The topic is on record — say so, and give the one
              step that moves things forward. The old copy here was a spinner
              reading "Matching…", shown precisely when NOTHING was matching:
              after the summon failed and the user dismissed the veil the
              conversation sat in that state forever, looking busy and offering
              no way out. */}
          {conversation.characters.length === 0 && conversation.messages.length === 0 && !pendingTopic && conversation.title && (
            <Space orientation="vertical" align="center" size="large" style={{ width: '100%', padding: '64px 0' }}>
              <Title level={3} className="display-serif-italic" style={{ margin: 0, textAlign: 'center', maxWidth: 480 }}>
                "{conversation.title}"
              </Title>
              <Button type="primary" onClick={event => openCharacterPicker(event.currentTarget)}>
                {t('home.pickPanelists')}
              </Button>
            </Space>
          )}
          {conversation.messages.length === 0 && (firstChar && !isMulti || (isMulti && roundtableTopics.length > 0)) && (() => {
            const rawQuestions = !isMulti && firstChar
              ? t(`characters.${firstChar.id}.questions`, { returnObjects: true })
              : roundtableTopics;
            // returnObjects can yield the key string if the bundle is missing the
            // key — guard so .map() below can't throw (matches the sibling paths above).
            const questions = Array.isArray(rawQuestions) ? (rawQuestions as string[]) : [];
            return (
              <div className="lt-chat-starters">
                <p>
                  {t('chat.noMessages')}
                </p>
                <div className="lt-starter-grid">
                  {questions.map((q) => (
                    <button key={q} type="button" className="lt-starter" onClick={() => handleSend(q)}>
                      <span>{q}</span>
                      <ArrowRightOutlined className="rtl:-scale-x-100" />
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {scrollEl && conversation.messages.length > 0 && (
            <Virtuoso
              key={conversationId}
              ref={virtuosoRef}
              customScrollParent={scrollEl}
              initialTopMostItemIndex={{ index: 'LAST', align: 'end' }}
              data={conversation.messages}
              computeItemKey={(_, msg) => msg.id}
              itemContent={renderMessage}
              increaseViewportBy={{ top: 240, bottom: 240 }}
            />
          )}
          {error && (() => {
            const s = useSettingsStore.getState();
            const isNetwork = /Failed to fetch|NetworkError|Load failed|ERR_NETWORK|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|timeout/i.test(error);
            // 「开中转」这个建议只有在【中转真的能转到这家】时才成立。
            //
            // Custom（llm）根本不走中转 —— resolveProvider 里的 useCors 要求
            // !isCustom，所以给它开中转开关，请求还是照原样发出去，一个字都不会变；
            // 设置页那一栏对 Custom 压根不渲染，用户过去找也找不到那个开关。
            // 而 Custom 连的又常常是本机 / 自建服务（README 主推 Ollama、LM Studio、
            // LiteLLM），「连不上」是它最常见的死法 —— 端口没起、地址写错、http
            // 写成 https，浏览器一律回一句 Failed to fetch。把这句话说成「CORS
            // 被拦、请用中转」再附一个点了没反应的按钮，是把人引向一条死路。
            //
            // 自填地址配内置公共中转同理：proxyWouldServe 为 false（名单外 + 局域网
            // 够不着 + 可能带 ?token 的地址不该交给第三方），中转帮不上忙。
            const relayAdapter = getAdapter(s.defaultProvider);
            const relayOverride = s.baseUrlByProvider?.[s.defaultProvider]?.trim();
            const relayCanServe =
              s.defaultProvider !== 'llm' &&
              !!relayAdapter &&
              proxyWouldServe(relayAdapter, relayOverride, s.corsProxy);
            const isCors = isNetwork && !s.corsEnabled[s.defaultProvider] && relayCanServe;
            // A 403 with the proxy off is the origin-block shape: the key is fine
            // and Test Connection passes, but the upstream WAF rejects requests
            // carrying a browser Origin. Routing through the proxy fixes it, so
            // offer the same one-click as the CORS case rather than a dead end.
            //
            // ⚠ 但 403 不止这一种。key 被吊销 / 打错、额度用尽、地区限制都回 403
            // （DeepSeek、智谱、千帆都这么答），而中转一个都救不了。只按状态码判，
            // 那几种会被套上「你的 key 没问题」的说法，真正写着原因的正文反而被
            // 丢掉，用户还会一键把这把坏 key 送去经过公共中转再 403 一次。
            // 判据取【正文里有没有可辨认的原因】：origin 拦截回的通常是一张 WAF
            // 的 HTML，正文里什么都没有 —— 这也正是状态码前缀要无条件保留的原因。
            const namesAReason = /api[\s_-]?key|token|unauthor|authenticat|credential|permission|quota|balance|insufficient|billing|expired|suspend|region|country/i.test(error);
            const isOriginBlocked = /^\[403\]/.test(error) && !namesAReason && !s.corsEnabled[s.defaultProvider] && relayCanServe;
            // 「静默超时」自成一支：连接是活的、状态码是 2xx，只是上游 180 秒
            // 一个字节都没吐（排队，或首字节前的深度推理不外发 reasoning delta）。
            // 不能落到 isNetwork 那支去劝人开中转 —— 跨域根本不是这次的死因。
            // 匹配的是 sse.ts 自己拼的串；改那句文案要连这里一起改（sse.test.ts 会红）。
            const isStalled = /^Stream stalled/.test(error);
            const isThinkingError = !isNetwork && s.thinkingLevel !== 'off' && s.thinkingLevel !== 'auto' && /\b(reasoning_effort|enable_thinking|thinking)\b/i.test(error);
            const { canRetry, retryFailed: retryLast } = isMulti ? roundtable : singleChat;
            if (isStalled) return (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                title={t('chat.streamStalled', { seconds: STALL_TIMEOUT_MS / 1000 })}
                description={<span style={{ fontSize: 12, color: 'var(--lt-ink-soft)', wordBreak: 'break-word' }}>{error}</span>}
                action={
                  <Space>
                    {s.thinkingLevel !== 'off' && (
                      <Button size="small" type="primary" disabled={!canRetry} onClick={() => { useSettingsStore.getState().setThinkingLevel('off'); retryLast(); }}>{t('chat.disableThinking')}</Button>
                    )}
                    <Button size="small" disabled={!canRetry} onClick={retryLast}>{t('chat.retry')}</Button>
                  </Space>
                }
              />
            );
            if (isCors || isOriginBlocked) return (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                title={t(isOriginBlocked ? 'chat.originBlocked' : 'chat.corsError')}
                // 原始报错【始终】显示。这一支是按形状猜的，猜错时用户至少还看得见
                // 上游到底说了什么，而不是对着一句「你的 key 没问题」走进死胡同。
                description={<span style={{ fontSize: 12, color: 'var(--lt-ink-soft)', wordBreak: 'break-word' }}>{error}</span>}
                action={
                  <Space>
                    <Button size="small" type="primary" disabled={!canRetry} onClick={() => { useSettingsStore.getState().setCorsEnabled(s.defaultProvider, true); retryLast(); }}>{t('chat.useCorsProxy')}</Button>
                    <Button size="small" type="link" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>
                  </Space>
                }
              />
            );
            if (isNetwork) return (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                title={t('chat.networkError')}
                description={<span style={{ fontSize: 12, color: 'var(--lt-ink-soft)', wordBreak: 'break-word' }}>{error}</span>}
                action={
                  <Space>
                    <Button size="small" type="primary" disabled={!canRetry} onClick={retryLast}>{t('chat.retry')}</Button>
                    {/* 中转帮不上忙的时候，解药在设置里（自定义地址 / 服务商 / key），
                        没有这一条用户就只剩一个「重试」，对着同一个死路重试。 */}
                    {!relayCanServe && (
                      <Button size="small" type="link" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>
                    )}
                  </Space>
                }
              />
            );
            if (isThinkingError) return (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 8 }}
                title={t('chat.thinkingUnsupported')}
                action={
                  <Space>
                    <Button size="small" type="primary" disabled={!canRetry} onClick={() => { useSettingsStore.getState().setThinkingLevel('off'); retryLast(); }}>{t('chat.disableThinking')}</Button>
                    <Button size="small" type="link" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>
                  </Space>
                }
              />
            );
            return (
              <Alert
                type="error"
                showIcon
                style={{ marginTop: 8 }}
                title={t('common.error', { message: error })}
                action={
                  <Space>
                    <Button size="small" disabled={!canRetry} onClick={retryLast}>{t('chat.retry')}</Button>
                    <Button size="small" type="link" onClick={() => navigate(lp('/settings'))}>{t('chat.goSettings')}</Button>
                  </Space>
                }
              />
            );
          })()}
        </div>
      </div>

      {/* Action row + composer share the transcript's column — otherwise the
          reader writes into a full-width field under a centered document. */}
      <footer className="lt-chat-footer" style={{ padding: GUTTER }}>
        <div className="lt-column" style={COLUMN}>
          {checkpoint && !isWorking && !pendingFocus && (waitingForChair || agendaAnswered || agendaPaused) && (
            <div className="lt-agenda-status" role="status">
              <strong>{t(waitingForChair ? 'roundtable.awaitChair'
                : phase === 'exchange' || agendaPaused ? 'roundtable.interimConclusion' : 'roundtable.discussionComplete')}</strong>
              {waitingForChair && checkpoint.question && <span>{checkpoint.question}</span>}
              {agendaAnswered && checkpoint.reason && <span>{checkpoint.reason}</span>}
            </div>
          )}
          {(isWorking || pendingFocus || canContinueDiscussion) && (
            <div className="lt-chat-controls">
              {isWorking ? (
                <div className="lt-chat-progress">
                  <Spin size="small" />
                  <span role="status">
                    {isSummarizing ? t('chat.summarizing') : isMulti && roundtable.currentRound
                      ? roundtable.currentSpeaker === '__moderator__'
                        ? t('roundtable.moderatorSynthesizing')
                        : speakerChar
                          ? t('roundtable.roundProgress', { name: t(`characters.${speakerChar.id}.name`) })
                          : t('roundtable.roundPreparing')
                      : t('chat.thinking')}
                  </span>
                  <Button danger size="small" onClick={isSummarizing ? () => summarizeAbortRef.current?.abort() : stopGenerating}>{t('chat.stop')}</Button>
                </div>
              ) : pendingFocus ? (
                <>
                  <Button
                    className="lt-main-action"
                    type="primary"
                    disabled={editingMsgId === pendingFocus.id || !pendingFocus.content.trim()}
                    onClick={() => roundtable.startFromFocus(conversationId, undefined, 'refine')}
                  >
                    {t(answeringChair ? 'roundtable.answerChair' : 'roundtable.refineAgenda')}
                  </Button>
                  <Button
                    disabled={editingMsgId === pendingFocus.id || !pendingFocus.content.trim()}
                    onClick={() => roundtable.startFromFocus(conversationId)}
                  >
                    {t('roundtable.replaceAgenda')}
                  </Button>
                </>
              ) : canContinueDiscussion ? (
                <>
                  {checkpoint?.status === 'continue' && <span role="status">{t('roundtable.interimConclusion')}</span>}
                  <Button className="lt-agenda-continue"
                    onClick={() => roundtable.addRounds(conversationId, 1)}
                    aria-describedby={checkpoint?.question ? continueQuestionId : undefined}
                  >
                    {t('roundtable.resumeDiscussion')}
                    {checkpoint?.question && <span id={continueQuestionId} hidden>{checkpoint.question}</span>}
                  </Button>
                </>
              ) : null}
            </div>
          )}
          {showLatest && (
            <Button
              className="lt-chat-latest"
              icon={<ArrowDownOutlined />}
              onClick={() => {
                positioningInitialTail.current = true;
                stickToBottomRef.current = true;
                setShowLatest(false);
                roundJumpRequest.current++;
                // Mount the virtual tail before pinning its outer transcript.
                virtuosoRef.current?.scrollToIndex({ index: 'LAST', align: 'end' });
                scrollToBottom();
                scrollEl?.focus({ preventScroll: true });
              }}
            >
              {t('chat.jumpLatest')}
            </Button>
          )}
          {shareStatus === 'tooLong' && (
            <Alert
              type="warning"
              showIcon
              closable
              onClose={() => setShareStatus('idle')}
              title={`${t('chat.shareTooLong')} — ${t('chat.shareTooLongHint')}`}
              style={{ margin: '4px 0' }}
            />
          )}
          <ChatInput
            key={conversationId}
            onSend={handleSend}
            submitLabel={waitingForChair ? t('roundtable.answerChair') : isMulti && hasUserTopic ? t('roundtable.updateFocus') : undefined}
            // Nobody at the table = nobody to talk to. Leaving the composer live
            // there let the user type into a trap: the send failed with a generic
            // "something went wrong" because there was no character to answer.
            disabled={isGenerating || isSummarizing || conversation.characters.length === 0}
            placeholder={
              conversation.characters.length === 0
                ? t('chat.pickPanelistsFirst')
                : !isMulti && firstChar
                  // One-on-one: name the thinker. "Adjust the discussion focus" is a
                  // roundtable affordance — a single voice has no focus to steer.
                  ? t('chat.inputPlaceholderSingle', { name: t(`characters.${firstChar.id}.name`) })
                  : isMulti && conversation.messages.length === 0
                    // A roundtable that has not started yet has no focus to steer
                    // either — the focus card only exists from the first directive
                    // on. Offer the first question instead.
                    ? t('chat.inputPlaceholderFirst')
                    : waitingForChair ? t('roundtable.chairAnswerPlaceholder') : t('chat.inputPlaceholder')
            }
          />
        </div>
      </footer>

      {showPicker && (
        <CharacterPicker
          onSelect={(char: Character) => {
            const store = useConversationStore.getState();
            const live = store.getConversation(conversationId);
            if (!live || hasConversationTask(conversationId) || live.characters.includes(char.id)) return;
            if (replaceSeat) store.replacePanelist(conversationId, replaceSeat, char.id);
            else if (live.characters.length < MAX_ROUNDTABLE_PARTICIPANTS) {
              updateCharacters(conversationId, [...live.characters, char.id]);
            }
          }}
          onClose={closeCharacterPicker}
          excludeIds={conversation.characters}
          replacingName={replaceSeat ? t('characters.' + replaceSeat + '.name') : undefined}
        />
      )}
    </div>
  );
}
