import { create } from 'zustand';
import { useConversationStore } from '../stores/conversations';
import { presetCharacters } from '../characters/presets';
import { buildSystemPrompt, resolveProvider, streamResponse, ROUNDTABLE_SUFFIX, MODERATOR_SYSTEM_PROMPT } from '../utils/prompt';
import i18n from '../i18n';
import { beginConversationTask, endConversationTask, hasConversationTask, stopConversationTask } from '../utils/conversationTasks';
import { discussionTailIndex, MAX_ROUNDTABLE_ROUNDS, hideModeratorPlan, moderatorRoutingSuffix, isRoundSelection, selectionForRound } from '../utils/roundtable';
import {
  automaticRoster, currentFocus, decideAgenda, discussionTailId, focusText, isFocus, moderatorEvidence,
  planContinuation, planReplay, planRound, planSynthesis, promptHistory, reconcileRetry, roundState,
  roundtableBrief, type RoundPlan,
} from '../utils/roundtableState';
import type { Conversation, Message, RoundSelection, RoundtableFocusMode } from '../types';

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
  failure: { job: RoundJob; error: string } | null;
  roundParticipants: string[];
}

const defaultState: ConvState = { speaker: null, round: null, failure: null, roundParticipants: [] };

interface RoundJob extends RoundPlan {
  topic?: string;
  anchorId?: string;
}

const useRoundtableState = create<Record<string, ConvState>>(() => ({}));

function updateConv(id: string, update: Partial<ConvState>) {
  useRoundtableState.setState(state => ({ [id]: { ...(state[id] ?? defaultState), ...update } }));
}

function openingOrder(roster: string[]) {
  const speakers = [...roster];
  if (speakers.length > 2) {
    for (let i = speakers.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [speakers[i], speakers[j]] = [speakers[j], speakers[i]];
    }
  }
  return speakers;
}

function exchangeQuestion() {
  return i18n.t('roundtable.openingExchangeQuestion');
}

async function runJob(id: string, job: RoundJob) {
  if (hasConversationTask(id)) return;
  const store = useConversationStore.getState();
  const conversation = store.getConversation(id);
  if (!conversation || discussionTailId(conversation) !== job.anchorId) return;
  const provider = resolveProvider();
  if (!provider) {
    updateConv(id, { failure: { job, error: i18n.t('chat.noApiKey') } });
    return;
  }
  const controller = beginConversationTask(id);
  if (!controller) return;
  updateConv(id, { failure: null });
  let current = job;
  try {
    while (current.budget > 0) {
      const { queue: speakers, selection } = current;
      updateConv(id, { round: current.firstRound, speaker: null, roundParticipants: selection.speakers });
      let pause = false;
      for (const [index, speaker] of speakers.entries()) {
        const live = store.getConversation(id);
        if (controller.signal.aborted || !live) return;
        const isModerator = speaker === MODERATOR_ID;
        const character = presetCharacters.find(c => c.id === speaker);
        if (isModerator || (character && live.characters.includes(speaker))) {
          updateConv(id, { speaker });
          const roster = isModerator && live.characters.length > 1 ? live.characters.filter(id => presetCharacters.some(c => c.id === id)) : undefined;
          const finalRound = current.budget === 1;
          const scopedRouting = current.firstRound > 1 || selection.speakers.length < live.characters.length;
          const evidence = roster ? moderatorEvidence(live, current.messageId) : undefined;
          const messages = isModerator
            ? buildModeratorMessages(id, provider.lang, job.topic, current.messageId, roster, finalRound, automaticRoster(live), selection, evidence)
            : buildRoundtableMessages(character!, id, provider.lang, job.topic, current.messageId, selection, scopedRouting);
          const messageId = current.messageId
            ?? store.addMessage(id, 'character', '', speaker, undefined, isModerator ? undefined : selection);
          // A resumed request can stop or fail before the first token.
          if (current.messageId) store.resumeRoundSpeech(id, messageId, selection);
          current = { ...current, messageId, anchorId: messageId };
          const delivered = await streamResponse(id, speaker, messages, provider, controller.signal, messageId, roster ? {
            visibleContent: hideModeratorPlan,
            complete(raw) {
              const latest = store.getConversation(id);
              if (!latest || latest.characters.length < 2) return;
              const eligible = latest.characters.filter(charId => presetCharacters.some(c => c.id === charId));
              const { next, pause: shouldPause } = decideAgenda(latest, eligible, raw, evidence ?? [], selection, job.topic, exchangeQuestion());
              pause = shouldPause;
              if (isRoundSelection(next)) store.setModeratorSelection(id, messageId, next);
            },
          } : undefined);
          if (controller.signal.aborted || !delivered) return;
          if (!isModerator) store.completeRoundSpeech(id, messageId);
          if (pause) return;
        }
        current = { ...current, queue: speakers.slice(index + 1), messageId: undefined };
      }
      const latest = store.getConversation(id);
      if (current.budget === 1 || !latest || controller.signal.aborted) return;
      const { checkpoint, session } = roundState(latest);
      if (latest.characters.length > 1 && checkpoint?.status !== 'continue') return;
      const next = selectionForRound(latest.characters, session, latest.pendingPanelists);
      current = { ...current, ...planRound(latest, next, current.budget - 1, current.firstRound + 1) };
    }
  } catch (err) {
    if (!controller.signal.aborted && store.getConversation(id)) {
      const error = err instanceof Error ? err.message : i18n.t('common.error', { message: '' });
      updateConv(id, { failure: { job: current, error } });
    }
  } finally {
    endConversationTask(id, controller);
    updateConv(id, { speaker: null, round: null, roundParticipants: [] });
  }
}

export function useRoundtable(activeConversationId: string) {
  function start(conv: Conversation, plan?: RoundPlan) {
    if (!plan) return;
    const focus = currentFocus(conv);
    return runJob(conv.id, { ...plan, topic: focus && focusText(focus), anchorId: discussionTailId(conv) });
  }

  function retryFailed() {
    const conv = useConversationStore.getState().getConversation(activeConversationId);
    if (!conv || !failed || discussionTailId(conv) !== failed.anchorId) return;
    return runJob(conv.id, { ...failed, ...reconcileRetry(conv, failed) });
  }

  function stageChairFocus(id: string, content: string) {
    useConversationStore.getState().stageChairFocus(id, content);
    updateConv(id, { failure: null });
  }

  async function sendMessage(conversationId: string, content: string, rounds = MAX_ROUNDTABLE_ROUNDS, resume = false) {
    const store = useConversationStore.getState();
    const conversation = store.getConversation(conversationId);
    if (!conversation || hasConversationTask(conversationId)) return;

    if (conversation.characters.length > 1 && conversation.messages.some(m => m.role === 'user')) {
      stageChairFocus(conversationId, content);
      if (resume) await startFromFocus(conversationId, rounds, 'refine');
      return;
    }
    store.addMessage(conversationId, 'user', content, undefined);
    const latest = store.getConversation(conversationId)!;
    const opening: RoundSelection = {
      ...(latest.characters.length > 1 && { phase: 'opening' }),
      speakers: openingOrder(latest.characters), question: roundtableBrief(latest)?.question ?? '',
    };
    await start(latest, planRound(latest, opening, rounds));
  }

  function retryFromIntervention(conversationId: string, messageId: string) {
    if (hasConversationTask(conversationId)) return;
    useConversationStore.getState().reopenIntervention(conversationId, messageId);
    updateConv(conversationId, { failure: null });
  }

  function startFromFocus(id: string, rounds = MAX_ROUNDTABLE_ROUNDS, mode: RoundtableFocusMode = 'replace', target?: string) {
    const store = useConversationStore.getState();
    const conv = store.getConversation(id);
    if (!conv || hasConversationTask(id) || (target && !conv.characters.includes(target))) return;
    const focusIndex = discussionTailIndex(conv.messages);
    const focus = conv.messages[focusIndex];
    if (focus?.characterId !== FOCUS_ID || !focus.content.trim()) return;
    const prior = conv.messages.slice(0, focusIndex - 1);
    const root = mode === 'replace' ? focus.content.trim()
      : [...prior].reverse().find(m => m.role === 'user' && m.focusMode === 'replace')?.focusRoot
        || prior.find(m => m.role === 'user')?.content.trim()
        || focus.content.trim();
    const lastModerator = [...prior].reverse().find(m => m.characterId === MODERATOR_ID);
    const requestedFact = lastModerator?.roundSelection?.status === 'chair'
      ? lastModerator.roundSelection.question : undefined;
    const speakers = target ? [target] : mode === 'refine'
      ? selectionForRound(conv.characters, prior, conv.pendingPanelists).speakers : openingOrder(conv.characters);
    const directive = focus.content.trim().replace(/[\u0000-\u001f]+/g, ' ').slice(0, 360);
    const scopedQuestion = target ? directive : requestedFact || directive;
    const selection: RoundSelection = {
      speakers, question: mode === 'refine' ? scopedQuestion : '',
      ...(target && { singleRound: true }),
      ...(mode === 'replace' && { phase: 'opening' }),
    };
    store.setFocusScope(id, focus.id, mode, root);
    return start(store.getConversation(id)!, planRound(conv, selection, rounds));
  }

  function continueFrom(id: string, speaker: string, rounds = MAX_ROUNDTABLE_ROUNDS, retried?: RoundSelection) {
    const conv = useConversationStore.getState().getConversation(id);
    if (!conv?.characters.length) return;
    return start(conv, planReplay(conv, speaker, rounds, retried));
  }

  function addRounds(id: string, count: number) {
    const conv = useConversationStore.getState().getConversation(id);
    if (conv) return start(conv, planContinuation(conv, count, exchangeQuestion()));
  }

  async function callOn(id: string, speaker: string, question = '') {
    const conv = useConversationStore.getState().getConversation(id);
    if (!conv || conv.characters.length < 2 || !conv.characters.includes(speaker) || hasConversationTask(id)) return;
    const directive = question.trim();
    const { checkpoint, canCallOn, completed } = roundState(conv);
    if (!canCallOn) return;
    if (directive) {
      stageChairFocus(id, directive);
      await startFromFocus(id, 1, 'refine', speaker);
    } else if (checkpoint?.question && checkpoint.status !== 'chair' && checkpoint.status !== 'done') {
      const selection: RoundSelection = { speakers: [speaker], question: checkpoint.question, singleRound: true,
        ...(checkpoint.grounding && { grounding: checkpoint.grounding }) };
      await start(conv, planRound(conv, selection, 1, completed + 1));
    }
  }

  function retryModerator(id: string) {
    const conv = useConversationStore.getState().getConversation(id);
    if (!conv) return;
    return start(conv, planSynthesis(conv));
  }

  const state = useRoundtableState(s => s[activeConversationId] ?? defaultState);
  const failed = state.failure?.job;
  return {
    sendMessage, continueFrom, addRounds, callOn, retryModerator, startFromFocus, retryFromIntervention,
    stop: () => stopConversationTask(activeConversationId),
    retryFailed,
    canRetry: !!failed && failed.anchorId === discussionTailId(useConversationStore.getState().getConversation(activeConversationId)),
    isGenerating: state.round !== null,
    currentSpeaker: state.speaker,
    roundParticipants: state.roundParticipants,
    currentRound: state.round,
    error: state.failure?.error ?? null,
  };
}

// ── Message builders ──────────────────────────────────────────────────

type RawMsg = { role: 'system' | 'user' | 'assistant'; content: string };

function chairContext(messages: Message[], focusIdx: number, topic: string) {
  const focus = messages[focusIdx];
  if (focus?.focusMode !== 'refine' || !focus.focusRoot) return topic;
  // Archived chair corrections are not opinions from the last AI synthesis.
  // The user’s latest direction wins if an earlier clarification conflicts.
  const earlier = messages.slice(0, focus.role === 'user' ? focusIdx : focusIdx - 1)
    .filter(m => m.role === 'user' && m.focusMode === 'refine')
    .slice(-4).map(m => m.focusDirective ?? m.content);
  return '[Chair’s original objective]: ' + focus.focusRoot
    + (earlier.length ? '\n\n[Earlier chair clarifications, unless superseded]:\n' + earlier.map(s => '- ' + s).join('\n') : '')
    + '\n\n[Chair’s current scope or clarification, follow this]: ' + topic;
}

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
  selection?: RoundSelection,
  scopedRouting = false,
): RawMsg[] {
  const conversation = useConversationStore.getState().getConversation(conversationId);
  if (!conversation) return [];
  const isMulti = conversation.characters.length > 1;
  const messages = promptHistory(conversation, omitMessageId);

  // Locate moderator syntheses, focus card, and the first user message
  const modIdxs: number[] = [];
  let focusIdx = -1;
  let firstUserIdx = -1;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].characterId === MODERATOR_ID) modIdxs.push(i);
    if (isFocus(messages[i])) focusIdx = i;
    if (messages[i].role === 'user' && firstUserIdx < 0) firstUserIdx = i;
  }
  const lastModIdx = modIdxs.length > 0 ? modIdxs[modIdxs.length - 1] : -1;
  const prevModIdx = modIdxs.length > 1 ? modIdxs[modIdxs.length - 2] : -1;
  const hasPrior = isMulti && lastModIdx >= 0;
  const isolatedOpening = isMulti && selection?.phase === 'opening';
  // Fresh directive: a focus card exists and has been created/edited since the last
  // moderator synthesis (i.e., the chair has adjusted the topic and no round has yet
  // absorbed the change).
  const hasFreshDirective = isMulti && focusIdx > lastModIdx;

  const resolvedTopic =
    (topic && topic.trim()) ||
    (focusIdx >= 0 ? focusText(messages[focusIdx]) : '') ||
    (firstUserIdx >= 0 ? messages[firstUserIdx].content.trim() : '');

  let suffix = '';
  if (isMulti) {
    suffix = ROUNDTABLE_SUFFIX;
    if (selection?.question && scopedRouting && !isolatedOpening) {
      suffix += selection.speakers[0] === character.id
        ? '\n\nFor this round, lead with a concrete answer to the current question. State the assumption your answer depends on.'
        : '\n\nFor this round, engage the lead’s specific reasoning. Challenge one assumption with a concrete example or boundary; do not manufacture disagreement.';
    }
    if (!isolatedOpening && messages[lastModIdx]?.roundSelection?.phase === 'opening') {
      suffix += '\n\nThis is the first exchange, not another opening statement. Refer to a named guest’s actual claim from the transcript and quote or paraphrase it accurately. '
        + 'Apply the same concrete case to that claim and your own explanation; explain where they diverge or why they do not. Answer any later reply instead of restating your original position.';
    }
    if (hasFreshDirective && resolvedTopic && !isolatedOpening) {
      suffix += `\n\nThe chair has revised the topic in the opening user message. Follow that direction and carry forward relevant insights from earlier rounds.`;
    }
  }

  const brief = roundtableBrief(conversation);
  const chairTask = isMulti ? conversation.panelTasks?.find(task => task.id === character.id)?.task : undefined;
  const assignment = chairTask ? undefined : brief?.seats.find(seat => seat.id === character.id)?.contribution;
  if (isolatedOpening) {
    suffix += '\n\nThis is an independent opening judgment. Answer the chair in one or two short paragraphs using your assigned lens. '
      + 'Give one claim with its premise, plus an overlooked condition or a competing explanation only if it matters. '
      + 'No other guest statements are provided. Do not presume agreement, invent evidence, or argue with an imagined speaker.';
  } else if (isMulti) {
    suffix += '\n\nAdd evidence, a counterexample, a decision boundary or a useful test from your own perspective. '
      + 'If someone already made the same point, do not recap it. Say briefly when you have nothing material to add; do not manufacture disagreement.';
  }
  const systemPrompt = buildSystemPrompt(character.systemPrompt, lang, suffix);
  const raw: RawMsg[] = [{ role: 'system', content: systemPrompt }];

  const chair = chairContext(messages, focusIdx, resolvedTopic);
  if (chair) raw.push({ role: 'user', content: chair });

  if (brief) {
    raw.push({ role: 'user', content: '[Opening brief, subordinate to the chair’s request]: '
      + JSON.stringify({ goal: brief.goal, deliverable: brief.deliverable, ...(assignment && { contribution: assignment }) }) });
  }
  if (chairTask) {
    raw.push({ role: 'user', content: '[Chair’s task for you (use this lens when relevant to the current question)]: ' + chairTask });
  }
  const modName = i18n.t('moderator.name');
  let citedSpeechIncluded = false;

  for (let i = 0; !isolatedOpening && i < messages.length; i++) {
    const msg = messages[i];

    // All user messages skipped — topic is already injected above.
    if (msg.role === 'user') continue;

    if (msg.characterId === MODERATOR_ID) {
      if (i >= prevModIdx) raw.push({ role: 'user', content: '[' + modName + ']: ' + hideModeratorPlan(msg.content, false) });
      continue;
    }

    if (!msg.characterId || msg.characterId.startsWith('__')) continue;

    // Character message — decide keep/drop based on compression window
    const isOwn = msg.characterId === character.id;
    const inRecentWindow = !hasPrior || i > prevModIdx; // previous round or current round (or full history)

    if (inRecentWindow) {
      const cited = msg.id === selection?.grounding?.statementId;
      citedSpeechIncluded ||= cited;
      const text = cited ? '[Statement under test]: ' + msg.content : msg.content;
      if (isOwn) {
        raw.push({ role: 'assistant', content: text });
      } else {
        raw.push({ role: 'user', content: '[' + getCharName(msg.characterId) + ']: ' + text });
      }
    }
  }

  if (citedSpeechIncluded && selection?.grounding) {
    raw.push({ role: 'user', content: '[Host’s link to the original question]: ' + selection.grounding.bearing });
  }
  if (selection?.question && selection.question !== resolvedTopic?.replace(/[\r\n\t]+/g, ' ')) {
    raw.push({ role: 'user', content: '[Question for this round]: ' + selection.question });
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
  roster?: string[],
  finalRound = false,
  automatic = false,
  selection?: RoundSelection,
  evidence?: Message[],
): RawMsg[] {
  const conversation = useConversationStore.getState().getConversation(conversationId);
  if (!conversation) return [];
  const messages = promptHistory(conversation, omitMessageId);

  let lastModIdx = -1;
  let focusIdx = -1;
  let firstUserIdx = -1;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].characterId === MODERATOR_ID) lastModIdx = i;
    if (isFocus(messages[i])) focusIdx = i;
    if (messages[i].role === 'user' && firstUserIdx < 0) firstUserIdx = i;
  }
  const hasFreshDirective = focusIdx > lastModIdx;

  const resolvedTopic =
    (topic && topic.trim()) ||
    (focusIdx >= 0 ? focusText(messages[focusIdx]) : '') ||
    (firstUserIdx >= 0 ? messages[firstUserIdx].content.trim() : '');

  let modSuffix = hasFreshDirective && resolvedTopic
    ? '\n\nThe chair has revised the topic in the opening user message. Open your synthesis with what changed and which earlier insights still apply. Carry forward only earlier points that still answer the current scope.'
    : '';
  const brief = roundtableBrief(conversation);
  if (roster) {
    modSuffix += moderatorRoutingSuffix(roster.map(id => ({
      id, name: getCharName(id), domains: presetCharacters.find(c => c.id === id)?.domain ?? [],
      contribution: brief?.seats.find(seat => seat.id === id)?.contribution,
      chairTask: conversation.panelTasks?.find(task => task.id === id)?.task,
    })), finalRound, automatic, selection?.phase === 'opening');
  }
  const systemPrompt = buildSystemPrompt(MODERATOR_SYSTEM_PROMPT, lang, modSuffix);
  const raw: RawMsg[] = [{ role: 'system', content: systemPrompt }];

  const chair = chairContext(messages, focusIdx, resolvedTopic);
  if (chair) raw.push({ role: 'user', content: chair });

  if (roster) {
    // chairContext already carries the exact user words (including the root
    // and amended scope separately on refinement). Point to it without
    // repeating a possibly long brief on every moderator turn.
    const source = messages[focusIdx]?.focusMode === 'refine' && messages[focusIdx]?.focusRoot
      ? 'the section labelled [Chair’s original objective] above'
      : 'the preceding request from the chair';
    const context = {
      originalQuestion: source,
      ...(brief && { goal: brief.goal, deliverable: brief.deliverable }),
      ...(selection?.question && { currentQuestion: selection.question }),
    };
    if (Object.keys(context).length) {
      raw.push({ role: 'user', content: '[Session agenda, subordinate to the chair’s request]: ' + JSON.stringify(context) });
    }
  }

  // The prior source speech is usually outside this moderator's current-round
  // window. Carry a bounded excerpt so the synthesis can evaluate the same claim.
  if (selection?.grounding) {
    const source = messages.find(m => m.id === selection.grounding?.statementId && m.role === 'character'
      && m.characterId && !m.characterId.startsWith('__'));
    if (source?.characterId) {
      const excerpt = source.content.length > 1400 ? source.content.slice(0, 1400) + '…' : source.content;
      raw.push({ role: 'user', content: '[Statement under test — ' + getCharName(source.characterId) + ']: '
        + excerpt + '\n[Host’s link to the original question]: ' + selection.grounding.bearing });
    }
  }

  // Own prior syntheses — assistant role tracks own evolution
  for (const msg of messages.filter(m => m.characterId === MODERATOR_ID).slice(-2)) {
    raw.push({ role: 'assistant', content: hideModeratorPlan(msg.content, false) });
  }

  const speeches = evidence ?? moderatorEvidence(conversation, omitMessageId);
  speeches.forEach((msg, index) => {
    const label = evidence ? '[Statement ' + (index + 1) + '] ' : '';
    raw.push({ role: 'user', content: '[' + getCharName(msg.characterId!) + ']: ' + label + msg.content });
  });

  return mergeConsecutive(raw);
}
