import type { Message, RoundSelection } from '../types';
import { discussionTailIndex, isRoundSelection } from './roundtable';

const MODERATOR_ID = '__moderator__';
const FOCUS_ID = '__focus__';

export function completedRound(message: Message, index: number, session: Message[]) {
  if (message.characterId !== MODERATOR_ID || message.moderatorPending || !message.content.trim()) return false;
  if (isRoundSelection(message.roundSelection)) return true;
  // Older conversations lack checkpoints and speech snapshots. A moderator
  // stream after a modern speech snapshot is incomplete until it is committed.
  let i = index - 1;
  while (session[i]?.characterId === '__summarize__') i--;
  const previous = session[i];
  return !!previous?.characterId && !previous.characterId.startsWith('__') && !previous.roundSelection;
}

// Early routed transcripts saved selections before they saved completion
// flags. Only infer completion for an entirely unmarked, settled round.
export function withLegacyCompletions(messages: Message[]) {
  let result = messages;
  let pending: number[] = [];
  let marked = false;
  for (const [i, m] of messages.entries()) {
    if (m.role === 'user' || m.characterId === FOCUS_ID || m.characterId === MODERATOR_ID) {
      if (!marked && pending.length && completedRound(m, i, messages)) {
        if (result === messages) result = messages.slice();
        for (const index of pending) result[index] = { ...messages[index], roundSpeechComplete: true };
      }
      pending = [];
      marked = false;
    } else if (m.roundSpeechComplete) {
      marked = true;
    } else if (m.roundSelection && m.content.trim() && !m.characterId?.startsWith('__')) {
      pending.push(i);
    }
  }
  return result;
}

// Before routing checkpoints, each round visited every seat. A later
// replay in the same transcript may already have a modern guest snapshot.
export function legacyRoundSelection(previous: Message, characters: string[]): RoundSelection | undefined {
  if (isRoundSelection(previous.roundSelection)) return;
  return { speakers: [...characters], question: '' };
}

// A legacy card was the complete editable objective, including any prior
// clarifications the chair kept. Treat it as a root, not an extra clarification.
function archiveScope(history: Message[], chair: number, text: string) {
  const scope = text.trim();
  if (scope && chair >= 0 && !history[chair].focusMode) {
    history[chair] = { ...history[chair], focusMode: 'replace', focusRoot: scope, focusDirective: scope };
  }
}

// A cut at the chair may exclude the card itself. A later intervention
// replaces that card but preserves its wording in the next focusSnapshot.
export function historyPrefix(messages: Message[], end: number, mode: 'truncate' | 'branch' = 'truncate') {
  const history = withLegacyCompletions(messages).slice(0, end);
  let chair = end - 1;
  while (chair >= 0 && history[chair].role !== 'user') chair--;
  if (chair < 0 || history[chair].focusSnapshot === undefined) return history;

  let card: Message | undefined;
  let started = false;
  for (let i = chair + 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'user') {
      if (!card && m.focusSnapshot) {
        // Only the previous wording belongs to this chair. Branching remaps
        // the temporary ID along with every other message in the prefix.
        card = { id: m.id, role: 'character', characterId: FOCUS_ID,
          timestamp: history[chair].timestamp, content: m.focusSnapshot };
      }
      break;
    }
    if (m.characterId === FOCUS_ID) {
      if (i < end) return history;
      card = m;
    } else if (m.characterId && m.characterId !== '__summarize__') {
      started = true;
    }
  }
  if (card && started) archiveScope(history, chair, card.content);
  // A branch includes the chair's editable draft. Truncation must still
  // cut exactly at the requested boundary, even when deleting a card.
  else if (card && mode === 'branch' && chair === end - 1) history.push(card);
  return history;
}

export function prepareFocusChange(messages: Message[]) {
  const tail = discussionTailIndex(messages);
  const snapshot = messages[tail]?.characterId === FOCUS_ID ? messages[tail].content.trim() : '';
  const history: Message[] = [];
  let chair = -1;
  for (const [index, message] of messages.entries()) {
    if (message.characterId !== FOCUS_ID) {
      if (message.role === 'user') chair = history.length;
      history.push(message);
      continue;
    }
    if (index < tail && !message.focusMode) archiveScope(history, chair, message.content);
  }
  return { history, snapshot };
}
