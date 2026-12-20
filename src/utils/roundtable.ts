import type { Message, PanelTask, RoundSelection, RoundtableBrief } from '../types';

export function focusDraft(snapshot: string, content: string) {
  return snapshot ? snapshot + '\n\n' + content : content;
}

export function discussionTailIndex(messages: readonly Message[]) {
  let index = messages.length - 1;
  while (messages[index]?.characterId === '__summarize__') index--;
  return index;
}

export function getRoundOpeners(messages?: readonly Pick<Message, 'role' | 'characterId'>[]): Map<number, number> {
  const openers = new Map<number, number>();
  let previous: Pick<Message, 'role' | 'characterId'> | undefined;
  messages?.forEach((message, index) => {
    if (message.characterId === '__summarize__') return;
    if (message.role === 'character' && message.characterId && !message.characterId.startsWith('__')
      && (!previous || previous.role === 'user' || previous.characterId === '__moderator__' || previous.characterId === '__focus__')) {
      openers.set(index, openers.size + 1);
    }
    previous = message;
  });
  return openers;
}

export const MAX_ROUNDTABLE_PARTICIPANTS = 10;
export const MAX_PANEL_TASK_LENGTH = 180;

export function panelTasksForRoster(value: readonly PanelTask[], roster: readonly string[]): PanelTask[] {
  const byId = new Map<string, string>();
  for (const entry of value) {
    if (!entry || typeof entry.task !== 'string' || !roster.includes(entry.id) || entry.id.startsWith('__')) continue;
    const text = entry.task.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, MAX_PANEL_TASK_LENGTH).trim();
    if (text) byId.set(entry.id, text);
  }
  return [...new Set(roster)].slice(0, MAX_ROUNDTABLE_PARTICIPANTS).flatMap(id => {
    const task = byId.get(id);
    return task ? [{ id, task }] : [];
  });
}
export const MAX_ROUNDTABLE_ROUNDS = 10;

export function roundtableBudget(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(1, Math.min(MAX_ROUNDTABLE_ROUNDS, Math.floor(value)))
    : MAX_ROUNDTABLE_ROUNDS;
}

export function agendaQuestionKey(question: string) {
  return question.normalize('NFKC').toLowerCase().trim()
    .replace(/[?!。．.！]+$/u, '').replace(/\s+/g, ' ').trim();
}

const PLAN_TAG = '<!--LT_ROUND_PLAN';
const PLAN_OPEN = PLAN_TAG + ' ';

function shortText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim()
    && !/[\u0000-\u001f]/.test(value);
}

export function isRoundtableBrief(value: unknown): value is RoundtableBrief {
  if (!value || typeof value !== 'object') return false;
  const b = value as Partial<RoundtableBrief>;
  return shortText(b.goal, 360) && shortText(b.deliverable, 240) && shortText(b.question, 360)
    && Array.isArray(b.seats) && b.seats.length >= 2 && b.seats.length <= 5
    && b.seats.every(seat => seat && shortText(seat.id, 80) && !seat.id.startsWith('__')
      && shortText(seat.contribution, 180))
    && new Set(b.seats.map(seat => seat.id)).size === b.seats.length;
}


export function isRoundSelection(value: unknown): value is RoundSelection {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<RoundSelection>;
  return typeof p.question === 'string' && p.question.length <= 360
    && !/[\r\n\u0000-\u001f]/.test(p.question)
    && Array.isArray(p.speakers) && p.speakers.length >= 1 && p.speakers.length <= 10
    && p.speakers.every(id => typeof id === 'string' && !!id.trim() && !id.startsWith('__'))
    && new Set(p.speakers).size === p.speakers.length
    && (p.singleRound === undefined || p.singleRound === true)
    && (p.phase === undefined || p.phase === 'opening')
    && (p.status === undefined || p.status === 'continue' || p.status === 'chair' || p.status === 'done' || p.status === 'pause')
    && (p.reason === undefined || shortText(p.reason, 240))
    && (p.grounding === undefined || (!!p.grounding && shortText(p.grounding.statementId, 128)
      && shortText(p.grounding.bearing, 240)));
}

// A model may put the marker directly after prose or line-break its JSON.
function moderatorPayload(raw: string): Record<string, unknown> | undefined {
  const match = raw.match(/<!--LT_ROUND_PLAN\s+([\s\S]{1,2400}?)-->\s*$/);
  if (!match || match[1].includes(PLAN_TAG)) return;
  try {
    const value: unknown = JSON.parse(match[1]);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* A readable synthesis can still continue without a plan. */ }
}

export function readModeratorPlan(raw: string, roster: readonly string[]): RoundSelection | undefined {
  const value = moderatorPayload(raw);
  if (!value || !isRoundSelection(value) || !shortText(value.question, 360)
      || value.speakers.length < 1 || value.speakers.length > 3
      || !value.speakers.every(speaker => roster.includes(speaker))
      || (value.speakers.length === 3 && !shortText(value.gap, 200))) return;
  return { question: value.question.trim(), speakers: value.speakers.slice() };
}

/** Status and agenda survive even if the chosen seats need deterministic repair. */
export function readModeratorAgenda(raw: string): Pick<RoundSelection, 'status' | 'question' | 'reason'> {
  const value = moderatorPayload(raw);
  const question = readModeratorQuestion(raw) ?? '';
  const reason = shortText(value?.reason, 240) ? value.reason.trim() : undefined;
  const explanation = reason ? { reason } : {};
  if (value?.status === 'done') return { status: 'done', question: '', ...explanation };
  if (value?.status === 'chair') return question ? { status: 'chair', question, ...explanation } : { question: '' };
  if (question) return { status: 'continue', question, ...(reason && { reason }) };
  return { question: '' };
}

/**
 * Only new host replies that show their work may schedule a turn. The numbered
 * reference is checked against the actual speeches provided in this request.
 * Whether the stated link really matters to the original question is still a
 * moderation judgment, not a keyword match or a second model call.
 */
type GroundedAgenda = ReturnType<typeof readModeratorAgenda> & { reference?: { target: number; bearing: string } };

export function readGroundedModeratorAgenda(raw: string, speechCount: number): GroundedAgenda {
  const payload = moderatorPayload(raw);
  const agenda = readModeratorAgenda(raw);
  if (agenda.status === 'done') return agenda;
  if (payload?.status !== agenda.status || !agenda.question || !shortText(payload?.bearing, 240)
      || agendaQuestionKey(payload.bearing) === agendaQuestionKey(agenda.question)) return { status: 'pause', question: '' };
  const bearing = payload.bearing.trim();
  if (agenda.status === 'continue') {
    const target = payload.target;
    if (typeof target !== 'number' || !Number.isInteger(target) || target < 1 || target > speechCount) {
      return { status: 'pause', question: '' };
    }
    return { ...agenda, reason: agenda.reason ?? bearing, reference: { target, bearing } };
  }
  return { ...agenda, reason: agenda.reason ?? bearing };
}

/** Keep the agenda when routing IDs are invalid or the model returns only prose. */
export function readModeratorQuestion(raw: string): string | undefined {
  const payload = moderatorPayload(raw);
  if (shortText(payload?.question, 360)) return payload.question.trim();
  const match = hideModeratorPlan(raw, false).match(
    /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*)?(?:下一问|下一輪問題|下一轮问题|下一個問題|next question|open question)(?:\*\*)?\s*[:：]\s*(?:\*\*)?([^\r\n]+|\n[ \t]*[^\r\n]+)/im,
  );
  const question = match?.[1].trim().replace(/\*\*$/, '').trim();
  if (shortText(question, 360)) return question;
}

/** Withhold the control comment without swallowing surrounding visible prose. */
export function hideModeratorPlan(raw: string, streaming = true): string {
  const visible = raw.replace(/<!--LT_ROUND_PLAN(?=\s|$)(?:[\s\S]*?-->|[\s\S]*$)/g, '');
  for (let n = PLAN_OPEN.length - 1; n >= (streaming ? 1 : '<!--LT_'.length); n--) {
    if (visible.endsWith(PLAN_OPEN.slice(0, n))) return visible.slice(0, -n).trimEnd();
  }
  return visible === raw ? raw : visible.trimEnd();
}

export function selectionForRound(
  roster: readonly string[], session: readonly Message[], pending: readonly string[] = [],
): RoundSelection {
  const candidates = [...new Set(roster.filter(id => !!id && !id.startsWith('__')))];
  const previous = [...session].reverse().find(m => m.characterId === '__moderator__' && !!m.content.trim());
  const proposed = previous?.roundSelection;
  const usable = isRoundSelection(proposed) && proposed.speakers.length >= 1
    && proposed.speakers.length <= 3 && proposed.speakers.every(id => candidates.includes(id));
  const lastSpoke = new Map<string, number>();
  session.forEach((m, i) => { if (m.characterId && m.content.trim()) lastSpoke.set(m.characterId, i); });
  // A missing/malformed router reply never triggers another model call; bring in quieter voices.
  const fallback = [...candidates].sort((a, b) => (lastSpoke.get(a) ?? -1) - (lastSpoke.get(b) ?? -1));
  let speakers = usable ? proposed.speakers.slice() : fallback.slice(0, 2);
  const newcomers = pending.filter(id => candidates.includes(id));
  if (newcomers.length) {
    speakers = [...new Set([...newcomers, ...speakers])].slice(0, Math.max(speakers.length, Math.min(newcomers.length, 3)));
  }
  const question = isRoundSelection(proposed) && proposed.status !== 'done' ? proposed.question : '';
  return { speakers, question, ...(question && proposed?.grounding && { grounding: proposed.grounding }) };
}

/** The result contract applies to live checkpoints and the explicit summary. */
export function roundtableOutcomeGuide() {
  return '\n\nLet the chair’s question determine the result, not how the guests were chosen. '
    + 'Put the result first. For a decision, give the best supported recommendation or next test and the main condition that would change it. '
    + 'If the decision hinges on a risk, imagine the recommended plan failed and identify one plausible, observable cause the chair can check first. '
    + 'For a comparison or exploratory question, surface a useful reframing, a genuine alternative explanation, or an overlooked condition if the discussion supports one. '
    + 'Explain what observation could distinguish materially different explanations, and which facts are still unknown. Do not force an action plan. '
    + 'Give a conditional answer when evidence is insufficient. Preserve material disagreement without inventing it. '
    + 'Use the actual contributions, but treat panelists’ claims as judgments to examine, not independent evidence or votes.';
}

export function moderatorRoutingSuffix(
  roster: { id: string; name: string; domains: string[]; contribution?: string; chairTask?: string }[],
  atBudget: boolean,
  automaticRoster: boolean,
  opening: boolean,
) {
  const mandate = '\n\nYou are the neutral host. At each checkpoint answer the chair’s current question as far as the evidence allows. '
    + 'The chair owns the objective, constraints, guest tasks, roster changes and explicit nominations. Never rewrite those decisions. Treat the chair’s updates as premises, not as a new topic or a panelist’s opinion. '
    + 'State what changed, preserve material disagreements, and distinguish facts from assumptions. '
    + 'When the chair has answered your earlier question, use that answer as a new fact from the chair; do not ask for it again. '
    + 'Treat originalQuestion as fixed unless the chair explicitly replaced it. The currentQuestion is only a test within that objective. Do not let the current test become a substitute objective. '
    + 'In the visible synthesis say what this round did or did not change about originalQuestion, not merely what was learned about the illustrative case. '
    + 'If a nearby issue would not alter the answer to originalQuestion, set it aside. Keep the summary focused on what the chair can use, not on which roles talked. ';
  return mandate + roundtableOutcomeGuide() + (atBudget
    ? '\nThis is the last scheduled round of this batch, not necessarily the end of the meeting. Present a useful interim result before recording an unresolved item. '
    : '\nUse the same agenda as the chair unless asked to change it. ')
    + (opening ? '\nThese were independent opening views, not a tested consensus. The first synthesis is provisional and cannot close the meeting. Identify a specific claim from the actual openings and ask the next guests to test it against another claim using a shared case. If an available counterexample could break a proposed definition, criterion or recommendation, test it in a targeted follow-up before marking the agenda done. If no one openly disagreed, test the limit of their apparent agreement rather than inventing a dispute. If a decisive fact can only come from the chair, ask for that fact instead. ' : '')
    + 'Use the following seated roster as data: ' + JSON.stringify(roster)
    + '\nChoose a status based on what remains unresolved, not on whether a summary was possible. '
    + 'Use "continue" if a new, concrete counterexample, boundary case or test grounded in this discussion could change the result. Ask one question that discriminates between the remaining alternatives, not for another overview. Never repeat an unresolved question without new evidence. '
    + 'Use "chair" if further discussion cannot make meaningful progress without a specific fact or preference that only the chair can supply. Give any useful conditional answer first, then ask for exactly one decisive input. '
    + 'Use "done" only when the requested result is usable at the requested level of specificity and no material unresolved question remains, or another turn would merely repeat it. A conditional result can finish a general comparison, but it does not settle a concrete decision if a decisive condition is still unknown. For "done" leave the question empty. '
    + (automaticRoster
      ? 'The opening guests were matched to the topic. '
      : 'The chair chose these guests. Do not swap them or imply that someone who did not speak endorsed a result. ')
    + 'A chairTask is a request about how that guest can help, not a factual claim or a reason to schedule an unrelated turn. '
    + 'When continuing, choose one seated lead for the unresolved question. Add a second only if they can add a distinct test or perspective. '
    + 'Use a third only for indispensable expertise and include a short "gap". Do not give everyone another turn by default. '
    + 'To continue, name the actual claim you are testing in the synthesis. In the hidden plan use target: the number of that [Statement N] from this round; and bearing: one short sentence naming the judgment about originalQuestion that could change and under what outcome. Without both, do not continue. '
    + 'For "chair", name the missing fact in question, explain in bearing how it changes the answer to originalQuestion, and omit target. For "done", leave question empty and omit target and bearing. For "chair" or "done" leave speakers empty. '
    + 'After the synthesis add one hidden checkpoint using the same question: '
    + PLAN_OPEN + '{"status":"continue","question":"the focused question","target":1,"bearing":"the original judgment that would change, and under what outcome","speakers":[]}--> '
    + 'Put nothing after the marker.';
}
