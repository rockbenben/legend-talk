import { create } from 'zustand';
import { useConversationStore } from '../stores/conversations';
import { presetCharacters } from '../characters/presets';
import { buildSystemPrompt, resolveProvider, streamResponse, ROUNDTABLE_SUFFIX, MODERATOR_SYSTEM_PROMPT } from '../utils/prompt';
import i18n from '../i18n';
import { beginConversationTask, endConversationTask, hasConversationTask, stopConversationTask } from '../utils/conversationTasks';
import type { Message } from '../types';

const MODERATOR_ID = '__moderator__';
const FOCUS_ID = '__focus__';

/**
 * Cached character-name lookup. `buildRoundtableMessages` is called per
 * character per round, and each call iterates the conversation history,
 * resolving the speaker's name via `i18n.t()` for every prior message. In a
 * long roundtable that's tens of thousands of t() calls per debate — each
 * cheap, but they add up to tens of ms cumulative work on the main thread.
 * The translation result is stable per (language, characterId), so we cache.
 */
const nameCache = new Map<string, string>();
/** Drop cached names so a renamed custom character isn't shown with its old name. */
export function clearNameCache() {
  nameCache.clear();
}
function getCharName(charId: string): string {
  const key = `${i18n.language}:${charId}`;
  const cached = nameCache.get(key);
  if (cached !== undefined) return cached;
  const name = i18n.t(`characters.${charId}.name`);
  nameCache.set(key, name);
  return name;
}

interface ConvState {
  speaker: string | null;
  round: number | null;
  totalRounds: number;
  error: string | null;
}

const defaultState: ConvState = { speaker: null, round: null, totalRounds: 0, error: null };

function lastIndex(messages: Message[], matches: (message: Message) => boolean) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (matches(messages[i])) return i;
  }
  return -1;
}

interface RoundJob {
  turns: string[][];
  firstRound: number;
  topic?: string;
  anchorId?: string;
  messageId?: string;
}

const failures = new Map<string, RoundJob>();
const useRoundtableState = create<Record<string, ConvState>>(() => ({}));

function updateConv(id: string, update: Partial<ConvState>) {
  useRoundtableState.setState(state => ({ [id]: { ...(state[id] ?? defaultState), ...update } }));
}

function planTurns(chars: string[], count: number, first?: string[]) {
  return Array.from({ length: count }, (_, index) => {
    const speakers = index === 0 && first ? [...first] : [...chars];
    if (!(index === 0 && first) && speakers.length > 2) fisherYatesShuffle(speakers);
    if (chars.length > 1) speakers.push(MODERATOR_ID);
    return speakers;
  });
}

async function runJob(id: string, job: RoundJob) {
  if (hasConversationTask(id)) return;
  const store = useConversationStore.getState();
  const conversation = store.getConversation(id);
  if (!conversation || conversation.messages.slice(-1)[0]?.id !== job.anchorId) return;
  const provider = resolveProvider();
  if (!provider) {
    failures.set(id, job);
    updateConv(id, { error: i18n.t('chat.noApiKey') });
    return;
  }
  const controller = beginConversationTask(id);
  if (!controller) return;
  failures.delete(id);
  updateConv(id, { error: null, totalRounds: job.firstRound + job.turns.length - 1 });
  let current = job;
  try {
    for (const speakers of job.turns) {
      updateConv(id, { round: current.firstRound, speaker: null });
      for (const speaker of speakers) {
        if (controller.signal.aborted || !store.getConversation(id)) return;
        const character = presetCharacters.find(c => c.id === speaker);
        if (speaker === MODERATOR_ID || character) {
          updateConv(id, { speaker });
          const messages = speaker === MODERATOR_ID
            ? buildModeratorMessages(id, provider.lang, job.topic, current.messageId)
            : buildRoundtableMessages(character!, id, provider.lang, job.topic, current.messageId);
          const messageId = current.messageId ?? store.addMessage(id, 'character', '', speaker);
          current = { ...current, messageId, anchorId: messageId };
          await streamResponse(id, speaker, messages, provider, controller.signal, messageId);
        }
        current = { ...current, turns: [current.turns[0].slice(1), ...current.turns.slice(1)], messageId: undefined };
      }
      current = { ...current, turns: current.turns.slice(1), firstRound: current.firstRound + 1 };
    }
  } catch (err) {
    if (!controller.signal.aborted && store.getConversation(id)) {
      failures.set(id, current);
      updateConv(id, { error: err instanceof Error ? err.message : i18n.t('common.error', { message: '' }) });
    }
  } finally {
    endConversationTask(id, controller);
    updateConv(id, { speaker: null, round: null });
  }
}

export function useRoundtable(activeConversationId: string) {
  function start(conversationId: string, turns: string[][], firstRound = 1) {
    const conv = useConversationStore.getState().getConversation(conversationId);
    if (!conv) return;
    return runJob(conversationId, {
      turns, firstRound,
      topic: conv.messages[lastIndex(conv.messages, m => m.characterId === FOCUS_ID)]?.content.trim() || undefined,
      anchorId: conv.messages.slice(-1)[0]?.id,
    });
  }

  async function sendMessage(conversationId: string, content: string, rounds: number = 3) {
    const store = useConversationStore.getState();
    const conversation = store.getConversation(conversationId);
    if (!conversation || hasConversationTask(conversationId)) return;

    if (conversation.characters.length > 1 && conversation.messages.some(m => m.role === 'user')) {
      const focus = conversation.messages[lastIndex(conversation.messages, m => m.characterId === FOCUS_ID && !!m.content.trim())];
      const snapshot = focus?.content.trim() || conversation.messages
        .filter(m => m.role === 'user' && m.content.trim()).map(m => m.content.trim()).join('\n\n');
      store.addMessage(conversationId, 'user', content, undefined, snapshot);
      store.removeMessagesByCharacterId(conversationId, FOCUS_ID);
      store.addMessage(conversationId, 'character', snapshot ? `${snapshot}\n\n${content}` : content, FOCUS_ID);
      failures.delete(conversationId);
      updateConv(conversationId, { error: null });
      return;
    }
    store.addMessage(conversationId, 'user', content, undefined);
    await start(conversationId, planTurns(conversation.characters, rounds));
  }

  /**
   * Retry a chair intervention message, preserving the focus snapshot captured when
   * the message was originally sent. Removes messages AFTER the intervention (keeps
   * the user message itself), then rebuilds the focus card as `snapshot + content`.
   * The chair clicks Start to run rounds on the rebuilt focus.
   */
  function retryFromIntervention(conversationId: string, messageId: string) {
    const store = useConversationStore.getState();
    const conv = store.getConversation(conversationId);
    if (!conv) return;
    const msg = conv.messages.find((m) => m.id === messageId);
    if (!msg || msg.role !== 'user' || msg.focusSnapshot === undefined) return;

    store.removeMessagesAfter(conversationId, messageId);
    const focusText = msg.focusSnapshot
      ? `${msg.focusSnapshot}\n\n${msg.content}`
      : msg.content;
    store.removeMessagesByCharacterId(conversationId, FOCUS_ID);
    store.addMessage(conversationId, 'character', focusText, FOCUS_ID);
  }

  function startFromFocus(id: string, rounds: number) {
    const conv = useConversationStore.getState().getConversation(id);
    if (!conv || !conv.messages[lastIndex(conv.messages, m => m.characterId === FOCUS_ID)]?.content.trim()) return;
    return start(id, planTurns(conv.characters, rounds));
  }

  function continueFrom(id: string, speaker: string, rounds: number) {
    const conv = useConversationStore.getState().getConversation(id);
    if (!conv?.characters.length) return;
    const { messages, characters } = conv;
    const sessionStart = lastIndex(messages, m => m.role === 'user' || m.characterId === FOCUS_ID);
    const session = messages.slice(sessionStart + 1);
    const completedRounds = session.filter(m => m.characterId === MODERATOR_ID && m.content.trim()).length;
    const currentRound = session.slice(lastIndex(session, m => m.characterId === MODERATOR_ID && !!m.content.trim()) + 1);
    const spoken = new Set(currentRound.filter(m => m.content.trim()).map(m => m.characterId));
    const remaining = [
      ...(characters.includes(speaker) ? [speaker] : []),
      ...characters.filter(id => id !== speaker && !spoken.has(id)),
    ];
    return start(id, planTurns(characters, Math.max(1, rounds - completedRounds), remaining), completedRounds + 1);
  }

  function addRounds(id: string, count: number) {
    const conv = useConversationStore.getState().getConversation(id);
    if (conv) return start(id, planTurns(conv.characters, count));
  }

  function retryModerator(id: string) {
    return start(id, [[MODERATOR_ID]]);
  }

  const state = useRoundtableState(s => s[activeConversationId] ?? defaultState);
  const failed = failures.get(activeConversationId);
  return {
    sendMessage, continueFrom, addRounds, retryModerator, startFromFocus, retryFromIntervention,
    stop: () => stopConversationTask(activeConversationId),
    retryFailed: () => failed && runJob(activeConversationId, failed),
    canRetry: !!failed && failed.anchorId === useConversationStore.getState()
      .getConversation(activeConversationId)?.messages.slice(-1)[0]?.id,
    isGenerating: state.round !== null,
    currentSpeaker: state.speaker,
    currentRound: state.round,
    totalRounds: state.totalRounds,
    error: state.error,
  };
}

// ── Message builders ──────────────────────────────────────────────────

type RawMsg = { role: 'system' | 'user' | 'assistant'; content: string };

function mergeConsecutive(raw: RawMsg[]): RawMsg[] {
  if (raw.length === 0) return [];
  const merged: RawMsg[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const last = merged[merged.length - 1];
    if (raw[i].role === last.role) {
      last.content += '\n\n' + raw[i].content;
    } else {
      merged.push({ ...raw[i] });
    }
  }
  return merged;
}

/**
 * Build messages for a character.
 *
 * Topic injection: the current topic (focus card content if any, otherwise the first
 * user message) is injected as a single user turn right after the system prompt. All
 * raw user messages in the conversation are skipped — they are either the topic itself
 * (msg1) or have already been absorbed into the focus card (msg2, msg3, ...), so
 * including them would double-count in the LLM context.
 *
 * Compression (when moderator syntheses exist):
 *   - Older rounds' other-character messages are dropped (absorbed by moderator syntheses)
 *   - Own older messages kept for stance continuity
 *   - Previous round + current round kept in full
 *   - All moderator syntheses kept (discussion evolution)
 */
function buildRoundtableMessages(
  character: { id: string; systemPrompt: string },
  conversationId: string,
  lang: string,
  topic?: string,
  omitMessageId?: string,
): RawMsg[] {
  const conversation = useConversationStore.getState().getConversation(conversationId);
  if (!conversation) return [];
  const isMulti = conversation.characters.length > 1;
  const messages = conversation.messages.filter((m) => m.id !== omitMessageId && m.content.trim());

  // Locate moderator syntheses, focus card, and the first user message
  const modIdxs: number[] = [];
  let focusIdx = -1;
  let firstUserIdx = -1;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].characterId === MODERATOR_ID) modIdxs.push(i);
    if (messages[i].characterId === FOCUS_ID) focusIdx = i;
    if (messages[i].role === 'user' && firstUserIdx < 0) firstUserIdx = i;
  }
  const lastModIdx = modIdxs.length > 0 ? modIdxs[modIdxs.length - 1] : -1;
  const prevModIdx = modIdxs.length > 1 ? modIdxs[modIdxs.length - 2] : -1;
  const hasPrior = isMulti && lastModIdx >= 0;
  // Fresh directive: a focus card exists and has been created/edited since the last
  // moderator synthesis (i.e., the chair has adjusted the topic and no round has yet
  // absorbed the change).
  const hasFreshDirective = isMulti && focusIdx > lastModIdx;

  const resolvedTopic =
    (topic && topic.trim()) ||
    (focusIdx >= 0 ? messages[focusIdx].content.trim() : '') ||
    (firstUserIdx >= 0 ? messages[firstUserIdx].content.trim() : '');

  let suffix = '';
  if (isMulti) {
    suffix = ROUNDTABLE_SUFFIX;
    if (resolvedTopic) {
      suffix += `\n\nThe question on the table: "${resolvedTopic}". Every paragraph you write must advance your own answer to this question, not your position relative to other speakers.`;
    }
    if (hasFreshDirective && resolvedTopic) {
      suffix += `\n\nThe chair (the user who convened this roundtable) has just updated the focus. The current focus (shown above) reflects their latest direction. Apply it in your next turn while keeping the useful depth prior rounds have already built on this topic.`;
    }
  }

  const systemPrompt = buildSystemPrompt(character.systemPrompt, lang, suffix);
  const raw: RawMsg[] = [{ role: 'system', content: systemPrompt }];

  // Inject the topic as the opening user turn. This is the sole source of the chair's
  // voice in context — raw user messages are skipped below.
  if (resolvedTopic) {
    raw.push({ role: 'user', content: resolvedTopic });
  }

  const modName = i18n.t('moderator.name');

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];

    // All user messages skipped — topic is already injected above.
    if (msg.role === 'user') continue;

    if (msg.characterId === MODERATOR_ID) {
      raw.push({ role: 'user', content: `[${modName}]: ${msg.content}` });
      continue;
    }

    if (!msg.characterId || msg.characterId.startsWith('__')) continue;

    // Character message — decide keep/drop based on compression window
    const isOwn = msg.characterId === character.id;
    const inRecentWindow = !hasPrior || i > prevModIdx; // previous round or current round (or full history)

    if (inRecentWindow) {
      if (isOwn) {
        raw.push({ role: 'assistant', content: msg.content });
      } else {
        raw.push({ role: 'user', content: `[${getCharName(msg.characterId)}]: ${msg.content}` });
      }
    } else if (isOwn) {
      // Older rounds: preserve only own messages for stance continuity
      raw.push({ role: 'assistant', content: msg.content });
    }
  }

  return mergeConsecutive(raw);
}

/**
 * Build messages for the moderator.
 *
 * Context: topic (focus card if any, else msg1) + own prior syntheses + current round
 * character messages. Raw user messages are skipped for the same reason as the character
 * builder: the topic carries the chair's voice already.
 */
function buildModeratorMessages(
  conversationId: string,
  lang: string,
  topic?: string,
  omitMessageId?: string,
): RawMsg[] {
  const conversation = useConversationStore.getState().getConversation(conversationId);
  if (!conversation) return [];
  const messages = conversation.messages.filter((m) => m.id !== omitMessageId && m.content.trim());

  let lastModIdx = -1;
  let focusIdx = -1;
  let firstUserIdx = -1;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].characterId === MODERATOR_ID) lastModIdx = i;
    if (messages[i].characterId === FOCUS_ID) focusIdx = i;
    if (messages[i].role === 'user' && firstUserIdx < 0) firstUserIdx = i;
  }
  const hasFreshDirective = focusIdx > lastModIdx;

  const resolvedTopic =
    (topic && topic.trim()) ||
    (focusIdx >= 0 ? messages[focusIdx].content.trim() : '') ||
    (firstUserIdx >= 0 ? messages[firstUserIdx].content.trim() : '');

  let modSuffix = '';
  if (resolvedTopic) {
    modSuffix = ` The discussion topic is: "${resolvedTopic}".`;
  }
  if (hasFreshDirective && resolvedTopic) {
    modSuffix += `\n\nThe chair (the user who convened this roundtable) has just updated the focus. The current focus (shown above) reflects their latest direction. Open your synthesis by briefly naming what the chair is redirecting toward and which depth from prior rounds carries forward. Orient your "unexplored angle" and "open question" around this current focus.`;
  }
  const systemPrompt = buildSystemPrompt(MODERATOR_SYSTEM_PROMPT, lang, modSuffix, false);
  const raw: RawMsg[] = [{ role: 'system', content: systemPrompt }];

  // Inject topic as the opening user turn (sole source of the chair's voice)
  if (resolvedTopic) {
    raw.push({ role: 'user', content: resolvedTopic });
  }

  // Own prior syntheses — assistant role tracks own evolution
  for (const msg of messages) {
    if (msg.characterId === MODERATOR_ID) {
      raw.push({ role: 'assistant', content: msg.content });
    }
  }

  // Current round character messages (after last moderator, or all if first round)
  const roundStart = lastModIdx >= 0 ? lastModIdx + 1 : 0;
  for (let i = roundStart; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'user') continue;
    if (!msg.characterId || msg.characterId.startsWith('__')) continue;
    raw.push({ role: 'user', content: `[${getCharName(msg.characterId)}]: ${msg.content}` });
  }

  return mergeConsecutive(raw);
}

function fisherYatesShuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
