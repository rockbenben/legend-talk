import { completedRound, legacyRoundSelection, withLegacyCompletions } from './roundtableHistory';
import type { Conversation, Message, RoundSelection } from '../types';
import { agendaQuestionKey, discussionTailIndex, isRoundSelection, readGroundedModeratorAgenda,
  readModeratorPlan, roundtableBudget, selectionForRound } from './roundtable';

const MODERATOR_ID = '__moderator__';
const FOCUS_ID = '__focus__';

function lastIndex(messages: Message[], matches: (message: Message, index: number, messages: Message[]) => boolean) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (matches(messages[i], i, messages)) return i;
  }
  return -1;
}

export function automaticRoster(conv: Conversation) {
  return conv.roundtableMode === 'adaptive' && conv.characters.length > 1;
}

// Later interventions remove the visible card. A rewind can then leave only
// the chair's confirmed directive, including edits made before it was started.
export function isFocus(message: Message) {
  return message.characterId === FOCUS_ID || (message.role === 'user' && !!message.focusMode);
}

export function focusText(message: Message) {
  if (message.role === 'user') {
    const saved = message.focusDirective || (message.focusMode === 'replace' && message.focusRoot);
    if (saved) return saved.trim();
  }
  return message.content.trim();
}

function contextStart(messages: Message[]) {
  const reset = lastIndex(messages, m => m.role === 'user' && m.focusMode === 'replace');
  return Math.max(0, reset);
}

// Explicit summaries do not supersede a failed or interrupted discussion turn.
export function discussionTailId(conv?: Conversation) {
  return conv?.messages[discussionTailIndex(conv.messages)]?.id;
}

function openingExchange(speakers: string[], question: string): RoundSelection {
  // A plain or premature closing response must not end an independent opening.
  // Keep the same chair's topic and ground the next turn in actual prior remarks,
  // without making another host request just to repair its routing.
  return {
    status: 'continue',
    speakers: speakers.slice(0, 2),
    question,
  };
}

export function roundtableBrief(conv: Conversation) {
  // A revised chair focus takes precedence over the brief from the opening roster.
  return automaticRoster(conv) && !conv.messages.some(isFocus)
    ? conv.roundtableBrief : undefined;
}

function sessionMessages(conv: Conversation) {
  return conv.messages.slice(lastIndex(conv.messages, m => m.role === 'user' || m.characterId === FOCUS_ID) + 1)
    .filter(m => m.characterId !== '__summarize__');
}

function speechFinished(message: Message) {
  return message.roundSelection ? !!message.roundSpeechComplete : !!message.content.trim();
}

export function promptHistory(conv: Conversation, omitMessageId?: string) {
  // Fragments remain visible in the transcript but cannot stand in for completed claims.
  return withLegacyCompletions(conv.messages.slice(contextStart(conv.messages))).filter((m, i, history) => {
    if (m.id === omitMessageId || !m.content.trim()) return false;
    return m.characterId === MODERATOR_ID ? completedRound(m, i, history) : speechFinished(m);
  });
}

function activeSpeeches(session: Message[]) {
  return session.slice(lastIndex(session, completedRound) + 1)
    .filter(m => m.characterId && !m.characterId.startsWith('__') && (m.content.trim() || m.roundSelection));
}

export function moderatorEvidence(conv: Conversation, omitMessageId?: string) {
  // Number actual speeches since the last focus or completed round. A seat
  // change affects who can speak next, not the statements already made.
  const session = sessionMessages(conv);
  return activeSpeeches(omitMessageId ? session.filter(m => m.id !== omitMessageId) : session)
    .filter(m => m.role === 'character' && m.content.trim() && speechFinished(m));
}

function resumeSelection(conv: Conversation, session: Message[], speeches: Message[], retried?: RoundSelection): RoundSelection {
  // Roster changes can remove seats. Never resurrect a removed speaker from old metadata.
  const snapshot = isRoundSelection(retried) ? retried : latestSnapshot(speeches);
  if (snapshot) {
    const speakers = snapshot.speakers.filter(id => conv.characters.includes(id));
    if (!speakers.length) {
      const replacements = snapshot.phase === 'opening' ? conv.characters
        : selectionForRound(conv.characters, session, conv.pendingPanelists).speakers;
      speakers.push(...replacements);
    }
    return {
      speakers, question: snapshot.question, ...(snapshot.phase && { phase: snapshot.phase }),
      ...(snapshot.singleRound && { singleRound: true }),
      ...(snapshot.grounding && { grounding: snapshot.grounding }),
    };
  }
  const previous = session[lastIndex(session, completedRound)];
  if (previous) {
    return legacyRoundSelection(previous, conv.characters)
      ?? selectionForRound(conv.characters, session, conv.pendingPanelists);
  }
  return {
    speakers: [...conv.characters],
    question: roundtableBrief(conv)?.question ?? '',
    ...(conv.messages[lastIndex(conv.messages, isFocus)]?.focusMode !== 'refine'
      && { phase: 'opening' as const }),
  };
}

function latestSnapshot(speeches: Message[]) {
  return speeches[lastIndex(speeches, m => isRoundSelection(m.roundSelection))]?.roundSelection;
}

export function currentFocus(conv: Conversation) {
  return conv.messages[lastIndex(conv.messages, isFocus)];
}

type Phase = 'idle' | 'draft' | 'guests' | 'host' | 'exchange' | 'ready' | 'chair' | 'closed';

// Reconstruct from the durable transcript. Summaries are orthogonal to scheduling.
export function roundState(conv: Conversation) {
  const session = sessionMessages(conv);
  const completed = session.filter(completedRound).length;
  const i = session.length - 1;
  const tail = session[i];
  const settled = !!tail && completedRound(tail, i, session);
  const checkpoint = settled ? tail.roundSelection : undefined;
  const last = conv.messages[discussionTailIndex(conv.messages)];
  const multi = conv.characters.length > 1;
  const pendingFocus = multi && last?.characterId === FOCUS_ID ? last : undefined;
  const hasUserTopic = conv.messages.some(m => m.role === 'user');
  const opening = completed === 1 && (checkpoint?.phase === 'opening'
    || session[i - 1]?.roundSelection?.phase === 'opening');
  let phase: Phase;
  if (!multi || !hasUserTopic) phase = 'idle';
  else if (pendingFocus) phase = 'draft';
  else if (!settled) phase = tail?.characterId === MODERATOR_ID ? 'host' : 'guests';
  else if (checkpoint?.status === 'chair') phase = 'chair';
  else if (checkpoint && (checkpoint.status === 'done' || !checkpoint.question)) phase = opening ? 'exchange' : 'closed';
  else phase = 'ready';

  return {
    phase, session, tail, completed, checkpoint: multi ? checkpoint : undefined,
    hasUserTopic, pendingFocus, speeches: activeSpeeches(session),
    canContinueDiscussion: phase === 'host' || phase === 'guests' || phase === 'exchange' || phase === 'ready',
    canCallOn: multi && hasUserTopic && !!checkpoint && phase !== 'chair',
  };
}

export interface RoundPlan {
  queue: string[];
  selection: RoundSelection;
  firstRound: number;
  budget: number;
  messageId?: string;
}

// Resolve only the current round. Future turns depend on the committed host response.
export function planRound(conv: Conversation, selection: RoundSelection, count: number,
  firstRound = 1, guests = selection.speakers, messageId?: string): RoundPlan {
  return {
    queue: conv.characters.length > 1 ? [...guests, MODERATOR_ID] : [...guests],
    selection, firstRound, budget: selection.singleRound ? 1 : roundtableBudget(count), messageId,
  };
}

function finished(speeches: Message[]) {
  return new Set(speeches.filter(speechFinished).map(m => m.characterId!));
}

// The saved order must reconstruct the queue after any interruption. Older
// retries sometimes saved seat order even though the retried guest went first.
function planGuests(conv: Conversation, selection: RoundSelection, count: number, round: number,
  spoken: Set<string>, first?: string, messageId?: string) {
  const prior = [...spoken].filter(id => selection.speakers.includes(id) && id !== first);
  const pending = selection.speakers.filter(id => !spoken.has(id) && id !== first);
  if (first && selection.speakers.includes(first)) pending.unshift(first);
  const ordered = { ...selection, speakers: [...prior, ...pending] };
  return planRound(conv, ordered, count, round, pending, first && pending[0] === first ? messageId : undefined);
}

export function planReplay(conv: Conversation, speaker: string, rounds: number, retried?: RoundSelection) {
  const { session, completed, speeches } = roundState(conv);
  const { characters } = conv;
  const spoken = finished(speeches);
  // The first speech may have held the only copy of a shuffle or nomination.
  let selection = resumeSelection(conv, session, speeches, retried);
  if (!selection.speakers.includes(speaker) && characters.includes(speaker)) {
    const paired = selection.speakers.find(id => !spoken.has(id));
    const previous = selection.speakers.filter(id => spoken.has(id));
    selection = { ...selection, speakers: [...previous, speaker, ...(paired && previous.length === 0 ? [paired] : [])] };
  }
  return planGuests(conv, selection, rounds - completed, completed + 1, spoken, speaker);
}

export function planSynthesis(conv: Conversation, count = 1, messageId?: string) {
  const { speeches, session, completed } = roundState(conv);
  // A host finishes the historical turn even if its entire panel has left.
  const selection = latestSnapshot(speeches) ?? resumeSelection(conv, session, speeches);
  return planRound(conv, selection, count, completed + 1, [], messageId);
}

export function planContinuation(conv: Conversation, count: number, exchangeQuestion: string) {
  const { phase, canContinueDiscussion, session, tail, completed, speeches } = roundState(conv);
  if (!canContinueDiscussion) return;
  if (phase === 'host') return planSynthesis(conv, count, tail.id);
  if (phase === 'exchange') {
    const exchange = openingExchange(selectionForRound(conv.characters, session).speakers, exchangeQuestion);
    return planRound(conv, { ...exchange, singleRound: true }, 1, completed + 1);
  }
  const selection = phase === 'ready'
    ? selectionForRound(conv.characters, session, conv.pendingPanelists)
    : resumeSelection(conv, session, speeches);
  if (roundtableBudget(count) === 1) selection.singleRound = true;
  const interrupted = phase === 'guests' && tail && !speechFinished(tail) ? tail : undefined;
  return planGuests(conv, selection, count, completed + 1, finished(speeches),
    interrupted?.characterId, interrupted?.id);
}

export function reconcileRetry(conv: Conversation, plan: RoundPlan): RoundPlan {
  if (plan.queue[0] === MODERATOR_ID) return plan;
  if (plan.selection.speakers.every(id => conv.characters.includes(id))) return plan;
  // Reroute only the seats. A failed bubble belongs to its original guest.
  const { speeches, session } = roundState(conv);
  const selection = resumeSelection(conv, session, speeches, plan.selection);
  return planGuests(conv, selection, plan.budget, plan.firstRound, finished(speeches), plan.queue[0], plan.messageId);
}

export function decideAgenda(latest: Conversation, eligible: string[], raw: string, evidence: Message[],
  selection: RoundSelection, topic: string | undefined, exchangeQuestion: string) {
  const session = sessionMessages(latest);
  const fallback = selectionForRound(eligible, session);
  const { reference, ...agenda } = readGroundedModeratorAgenda(raw, evidence.length);
  // Numbered statements are local to this prompt; save the message ID
  // so reloading, a manual continuation or a retry gets the same source.
  const source = reference && evidence[reference.target - 1];
  const grounding = source && reference ? { statementId: source.id, bearing: reference.bearing } : undefined;
  const routed = readModeratorPlan(raw, eligible);
  const key = agendaQuestionKey(agenda.question);
  const opening = selection.phase === 'opening';
  const chairTopic = opening && (topic || latest.messages[lastIndex(latest.messages, m => m.role === 'user')]?.content);
  const repeated = !!key && (key === agendaQuestionKey(selection.question) ||
    (!!chairTopic && key === agendaQuestionKey(chairTopic)) ||
    session.some(m => m.characterId === MODERATOR_ID &&
      m.roundSelection?.status === 'continue' && agendaQuestionKey(m.roundSelection.question) === key));
  const needsOpeningExchange = opening && (agenda.status === 'done' || !key || repeated);
  const next = {
    ...(needsOpeningExchange ? openingExchange(fallback.speakers, exchangeQuestion) : {
      speakers: routed?.speakers ?? fallback.speakers,
      ...agenda,
      ...(grounding && { grounding }),
    }),
    ...(opening && { phase: 'opening' as const }),
  };
  // Only a genuine request for the chair's input (or user stop /
  // provider failure) may interrupt before the first exchange.
  const pause = !needsOpeningExchange && (!key || agenda.status === 'chair' || agenda.status === 'done' || repeated);
  return { next, pause };
}
