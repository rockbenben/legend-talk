import { deepStrictEqual, ok } from 'node:assert/strict';
import type { Conversation, Message, RoundSelection } from '../../src/types';
import { historyPrefix, prepareFocusChange } from '../../src/utils/roundtableHistory';
import { currentFocus, focusText, moderatorEvidence, planContinuation, planReplay, reconcileRetry, roundState } from '../../src/utils/roundtableState';

const host = '__moderator__';
const summary = '__summarize__';
const topic: Message = { id: 'topic', role: 'user', content: 'Topic', timestamp: 0 };
function entry(characterId: string, roundSelection?: RoundSelection): Message {
  return { ...topic, role: 'character', characterId, id: characterId, roundSelection };
}
function conversation(characters: string[], ...messages: Message[]): Conversation {
  return { id: 'c', type: 'roundtable', characters, messages: [topic, ...messages], createdAt: 0, updatedAt: 0 };
}

function orders(ids: string[]): string[][] {
  return ids.flatMap(id => [[id], ...orders(ids.filter(other => other !== id)).map(rest => [id, ...rest])]);
}

it('separates drafts, archived scopes and later instructions at every legacy cut', () => {
  let checked = 0;
  for (const modern of [true, false]) for (const started of [true, false]) {
    for (const extra of [[], [entry(summary)]]) for (const card of [true, false]) {
      const chair: Message = { ...topic, id: 'chair', focusSnapshot: topic.content,
        ...(modern && { focusMode: 'refine', focusRoot: 'Root', focusDirective: 'Saved' }) };
      const messages = [topic, chair, ...(card ? [{ ...entry('__focus__'), content: 'Edited' }] : []),
        ...(started ? [entry('a'), entry(host)] : []), ...extra];
      const later = { ...topic, id: 'later', focusSnapshot: 'Edited', content: 'Later' };
      const original = JSON.stringify(messages);
      const { history, snapshot } = card ? prepareFocusChange(messages)
        : { history: historyPrefix([...messages, later], messages.length), snapshot: '' };
      expect(history[1].focusDirective).toBe(modern ? 'Saved' : started ? 'Edited' : undefined);
      expect(snapshot).toBe(card && !started ? 'Edited' : '');
      expect(JSON.stringify(history)).not.toContain('Later');
      expect(JSON.stringify(messages)).toBe(original);
      expect(prepareFocusChange(history).history).toEqual(history);
      checked++;
    }
  }
  expect(checked).toBe(16);
});

// Exhaustive finite model. The oracle uses the original order and a completed
// prefix, independently of the transcript classifier and routing implementation.
it('checks guest interruption, seat changes, retry, replay and host recovery over all bounded prefixes', () => {
  let checked = 0;
  const ids = ['a', 'b', 'c'];
  for (const speakers of orders(ids)) {
    for (let mask = 0; mask < 8; mask++) {
      const live = ids.filter((_, i) => mask & (1 << i));
      const roster = [...live, 'd', 'e'];
      for (const limit of [false, true]) for (const extra of [[], [entry(summary)]]) {
        const selection: RoundSelection = {
          speakers, question: 'Confirmed scope?', ...(limit && { singleRound: true }),
          grounding: { statementId: 'source', bearing: 'Evidence' },
        };
        const prefix: Message[] = [entry('source'), entry(host, { speakers: ['a'], question: 'Old question?' })];
        for (const [i, id] of speakers.entries()) {
          const pending = entry(id, selection);
          const conv = conversation(roster, ...prefix, pending, ...extra);
          const expected = speakers.slice(i).filter(s => live.includes(s));
          const resumed = planContinuation(conv, 3, 'Exchange')!;
          const replay = planReplay(conversation(roster, ...prefix), id, 4, selection);
          const retry = reconcileRetry(conv, {
            firstRound: 2, queue: [...speakers.slice(i), host], selection, budget: limit ? 1 : 3, messageId: id,
          });
          for (const plan of [resumed, replay, retry]) {
            const trace = JSON.stringify({ speakers, roster, i, limit, extra, plan });
            deepStrictEqual(plan.selection.question, selection.question, trace);
            deepStrictEqual(plan.selection.grounding, selection.grounding, trace);
            deepStrictEqual(plan.budget, limit ? 1 : 3, trace);
            deepStrictEqual(plan.firstRound, 2, trace);
            deepStrictEqual(plan.queue[plan.queue.length - 1], host, trace);
            ok(plan.queue.slice(0, -1).every(s => roster.includes(s)), trace);
            deepStrictEqual(new Set(plan.queue).size, plan.queue.length, trace);
            if (speakers.some(s => live.includes(s))) deepStrictEqual(plan.queue, [...expected, host], trace);
            else if (i === 0) ok(plan.queue.length > 1, trace);
          }
          deepStrictEqual(resumed.messageId, live.includes(id) ? id : undefined);
          deepStrictEqual(retry.messageId, resumed.messageId);
          deepStrictEqual(retry.queue, resumed.queue);
          prefix.push({ ...pending, roundSpeechComplete: true });
          checked++;
        }
        const interrupted = conversation(roster, ...prefix, { ...entry(host), id: 'partial' }, ...extra);
        const plan = planContinuation(interrupted, 3, 'Exchange')!;
        deepStrictEqual(plan.queue, [host]);
        deepStrictEqual(plan.messageId, 'partial');
        deepStrictEqual(plan.selection, selection);
        checked++;
      }
    }
  }
  expect(checked).toBe(1536);
});

it('checks the transition table including closed openings, chair input, drafts and legacy transcripts', () => {
  const roster = ['a', 'b'];
  const conv = conversation(roster);
  const state = () => roundState(conv).phase;
  expect(state()).toBe('guests');
  conv.messages.push(entry('a'), entry(host));
  expect(state()).toBe('ready');
  conv.messages.push({ ...topic, id: 'update' }, entry('__focus__'), entry(summary));
  expect(state()).toBe('draft');
  expect(planContinuation(conv, 1, '')).toBeUndefined();
  for (const opening of [true, false]) for (const status of ['continue', 'chair', 'done', 'pause'] as const) {
    for (const question of ['', 'Why?']) for (const extra of [[], [entry(summary)]]) {
      const decision: RoundSelection = { speakers: ['b'], question, status, ...(opening && { phase: 'opening' }) };
      const saved = conversation(roster, entry('a'), entry(host, decision), ...extra);
      const blocked = status === 'chair' || (!opening && (status === 'done' || !question));
      expect(roundState(saved).canContinueDiscussion).toBe(!blocked);
      expect(!!planContinuation(saved, 1, 'Exchange')).toBe(!blocked);
      expect(roundState(saved).canCallOn).toBe(status !== 'chair');
    }
  }
});

it('hears the whole replacement panel when nobody from an interrupted opening remains', () => {
  const original: RoundSelection = { speakers: ['a', 'b'], phase: 'opening', question: 'Opening?' };
  const roster = ['c', 'd', 'e', 'f'];
  const conv = conversation(roster, entry('a', original));
  conv.pendingPanelists = roster;
  const resumed = planContinuation(conv, 1, 'Exchange')!;
  const replay = planReplay(conversation(roster), 'a', 1, original);
  const retry = reconcileRetry(conv, {
    selection: original, queue: ['a', 'b', host], budget: 1, messageId: 'a', firstRound: 1,
  });
  for (const plan of [resumed, replay, retry]) {
    expect(plan.queue).toEqual([...roster, host]);
    expect(plan.messageId).toBeUndefined();
    expect(plan.selection).toMatchObject({ phase: 'opening', question: 'Opening?', speakers: roster });
  }
});

it('replays every unfinished legacy seat across 6,144 prefixes without changing new routed rounds', () => {
  const ids = ['a', 'b', 'c', 'd'];
  let checked = 0;
  for (const order of orders(ids).filter(o => o.length === ids.length)) {
    for (let mask = 0; mask < 16; mask++) {
      const seats = ids.map((id, i) => mask & (1 << i) ? id : 'replacement-' + id);
      for (const prior of [1, 2]) for (const summaries of [false, true]) {
        const prefix: Message[] = [];
        for (let r = 0; r < prior; r++) {
          for (const id of [...ids, host]) prefix.push({ ...entry(id), id: r + id });
          if (summaries) prefix.push({ ...entry(summary), id: r + summary });
        }
        for (const [i, target] of order.entries()) {
          const conv = conversation(seats, ...prefix);
          conv.pendingPanelists = seats.filter(id => !ids.includes(id));
          const expected = seats.filter(id => !order.slice(0, i).includes(id));
          const replay = planReplay(conv, target, 10);
          const first = seats.includes(target) ? [target] : [];
          deepStrictEqual(replay.queue, [...first, ...expected.filter(id => id !== target), host]);
          deepStrictEqual(replay.firstRound, prior + 1);
          deepStrictEqual(replay.budget, 10 - prior);
          if (i > 0) deepStrictEqual(planContinuation(conv, 1, 'Exchange')?.queue, [...expected, host]);
          prefix.push(entry(target));
          if (summaries) prefix.push({ ...entry(summary), id: target + summary });
          checked++;
        }
      }
    }
  }
  expect(checked).toBe(6144);
  const routed = conversation(ids, entry('a'), entry(host, { speakers: ['d'], question: 'Why?' }));
  expect(planReplay(routed, 'd', 10).queue).toEqual(['d', host]);
});

it('checks replay → stop → reload → resume → synthesis for all four-seat orders and retry positions', () => {
  const roster = ['a', 'b', 'c', 'd'];
  let checked = 0;
  for (const order of orders(roster).filter(ids => ids.length === 4)) {
    for (const [i, target] of order.entries()) {
      const prior = order.slice(0, i);
      const expected = [target, ...roster.filter(id => !prior.includes(id) && id !== target)];
      for (const partial of ['', 'fragment']) for (const stale of [false, true]) {
        for (const extra of [[], [entry(summary)]]) for (const opening of [true, false]) {
          const prefix = opening ? [] : [entry('previous'), entry(host)];
          const conv = conversation(roster, ...prefix, ...prior.map(id => entry(id)));
          const replay = planReplay(conv, target, 10);
          deepStrictEqual(replay.queue, [...expected, host]);
          const actualOrder = [...prior, ...expected];
          deepStrictEqual(replay.selection.speakers, actualOrder);
          // Some deployed snapshots saved seat order instead of execution order.
          const selection = stale ? { ...replay.selection, speakers: roster } : replay.selection;
          conv.messages.push({ ...entry(target, selection), content: partial }, ...extra);
          for (const stopAgain of [true, false]) {
            const restored: Conversation = JSON.parse(JSON.stringify(conv));
            const plan = planContinuation(restored, 1, 'Exchange')!;
            deepStrictEqual(plan.queue, [...expected, host]);
            deepStrictEqual(plan.selection.speakers, actualOrder);
            deepStrictEqual(plan.messageId, target);
            deepStrictEqual(plan.budget, 1);
            const interrupted = conv.messages.find(m => m.id === plan.messageId)!;
            interrupted.roundSelection = plan.selection;
            if (stopAgain) continue;
            interrupted.content = 'complete';
            interrupted.roundSpeechComplete = true;
            for (const id of expected.slice(1)) {
              conv.messages.push({ ...entry(id, plan.selection), roundSpeechComplete: true });
            }
          }
          const hostTurn = planContinuation(conv, 1, 'Exchange')!;
          deepStrictEqual(hostTurn.queue, [host]);
          deepStrictEqual(moderatorEvidence(conv).map(m => m.id), actualOrder);
          checked++;
        }
      }
    }
  }
  expect(checked).toBe(1536);
});

it('checks chair cut → reload → resume for live and archived cards without promoting drafts', () => {
  const chair = { ...topic, id: 'chair', content: 'Narrow', focusSnapshot: topic.content };
  const card = { ...entry('__focus__'), content: 'Confirmed' };
  const next = { ...chair, id: 'next', focusSnapshot: card.content, content: 'Later' };
  let checked = 0;
  for (const visible of [true, false]) for (const started of [true, false]) {
    for (const before of [[], [entry(summary)]]) for (const after of [[], [entry(summary)]]) {
      const messages = [topic, chair, ...(visible ? [card] : []), ...before,
        ...(started ? [entry('a'), entry(host)] : []), ...after, ...(visible ? [] : [next])];
      const original = JSON.stringify(messages);
      const cut = historyPrefix(messages, 2);
      const restored = { ...conversation(['a', 'b']), messages: JSON.parse(JSON.stringify(cut)) };
      expect(cut).toHaveLength(2);
      expect(currentFocus(restored) && focusText(currentFocus(restored))).toBe(started ? card.content : undefined);
      expect(JSON.stringify(cut)).not.toContain('Later');
      expect(JSON.stringify(messages)).toBe(original);
      expect(historyPrefix(cut, 2)).toEqual(cut);
      const branch = historyPrefix(messages, 2, 'branch');
      const reloaded = { ...restored, messages: JSON.parse(JSON.stringify(branch)) };
      expect(roundState(reloaded).phase).toBe(started ? 'guests' : 'draft');
      expect(!!planContinuation(reloaded, 1, 'Exchange')).toBe(started);
      expect(focusText(currentFocus(reloaded))).toBe(card.content);
      expect(JSON.stringify(branch)).not.toContain('Later');
      checked++;
    }
  }
  expect(checked).toBe(16);
});
