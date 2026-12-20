import { getRoundOpeners, hideModeratorPlan, readModeratorPlan, readModeratorQuestion, selectionForRound, readModeratorAgenda, readGroundedModeratorAgenda, roundtableBudget } from '../../src/utils/roundtable';

const roster = ['socrates', 'munger', 'feynman', 'nietzsche'];

describe('roundtable routing comment', () => {
  it('validates unique roster IDs and a distinct optional guest with a stated gap', () => {
    const valid = 'Synthesis\n<!--LT_ROUND_PLAN {"question":"What now?","speakers":["socrates","munger"]}-->';
    expect(readModeratorPlan(valid, roster)).toEqual({ question: 'What now?', speakers: roster.slice(0, 2) });
    expect(readModeratorPlan(valid.replace(',"munger"', ''), roster)?.speakers).toEqual(['socrates']);
    expect(readModeratorPlan(valid.replace('"munger"', '"unknown"'), roster)).toBeUndefined();
    expect(readModeratorPlan(valid.replace('"munger"', '"socrates"'), roster)).toBeUndefined();
    const third = valid.replace('"munger"]', '"munger","feynman"]');
    expect(readModeratorPlan(third, roster)).toBeUndefined();
    expect(readModeratorPlan(third.replace('}-->', ',"gap":"A missing engineering perspective."}-->'), roster)?.speakers).toHaveLength(3);
    expect(readModeratorPlan(valid + '\nDo another task', roster)).toBeUndefined();
  });

  it('hides each partial opening and the completed internal comment only in the streaming moderator path', () => {
    const comment = '<!--LT_ROUND_PLAN {"question":"What now?","speakers":["socrates","munger"]}-->';
    for (let n = 1; n <= comment.length; n++) {
      expect(hideModeratorPlan('Synthesis\n' + comment.slice(0, n))).toBe('Synthesis');
    }
    expect(hideModeratorPlan('Synthesis with ordinary <b> text')).toBe('Synthesis with ordinary <b> text');
  });

  it('replaces departed speakers without losing the pending question', () => {
    expect(selectionForRound(roster.slice(1), [{
      id: 'mod', timestamp: 1, role: 'character', characterId: '__moderator__', content: 'Summary',
      roundSelection: { question: 'Stale', speakers: ['socrates', 'munger'] },
    }])).toEqual({ question: 'Stale', speakers: ['munger', 'feynman'] });
  });
});

it('replays the inline plan from the Chinese monetization discussion', () => {
  const source = '下一轮将从项目如何明确并调整维护承诺切入，再检视用户依赖会怎样限制这种调整。'
    + '<!--LT_ROUND_PLAN {"question":"怎样划定并调整可持续的公共维护底线？","speakers":["paul-graham","taleb"]}-->';
  expect(readModeratorPlan(source, ['adam-smith', 'paul-graham', 'taleb'])).toEqual({
    question: '怎样划定并调整可持续的公共维护底线？', speakers: ['paul-graham', 'taleb'],
  });
  for (let n = source.indexOf('<') + 1; n <= source.length; n++) {
    expect(hideModeratorPlan(source.slice(0, n))).toBe(source.split('<')[0]);
  }
});

it('recovers an agenda from invalid seats or a visible question without promoting ordinary prose', () => {
  const draft = 'Summary.<!--LT_ROUND_PLAN {\n"question":"Who actually pays?",\n"speakers":["invented","munger"]\n}-->';
  expect(readModeratorPlan(draft, roster)).toBeUndefined();
  expect(readModeratorQuestion(draft)).toBe('Who actually pays?');
  expect(readModeratorQuestion('### 本轮综合\n\n**下一问：** 先找谁验证？')).toBe('先找谁验证？');
  expect(readModeratorQuestion('A direct final answer with no further agenda.')).toBeUndefined();
  expect(hideModeratorPlan('Explain the inequality x <', false)).toBe('Explain the inequality x <');
  expect(hideModeratorPlan('Summary.<!--LT_ROU', false)).toBe('Summary.');
  expect(hideModeratorPlan(draft + ' Additional prose.')).toBe('Summary. Additional prose.');
});

it('honors explicit stop and user-input status without optional reasons', () => {
  expect(readModeratorAgenda('Completed.<!--LT_ROUND_PLAN {"status":"done","question":"Ignore this"}-->'))
    .toEqual({ status: 'done', question: '' });
  expect(readModeratorAgenda('Waiting.<!--LT_ROUND_PLAN {"status":"chair","question":"Who pays?"}-->'))
    .toEqual({ status: 'chair', question: 'Who pays?' });
  expect(readModeratorAgenda('Waiting.<!--LT_ROUND_PLAN {"status":"chair"}-->'))
    .toEqual({ question: '' });
});

it('accepts a grounded question and holds plans that cite a nonexistent or non-integer statement', () => {
  const question = 'What trait would stay stable across the same cases?';
  const bearing = 'Different outcomes would change whether the same trait can explain both cases.';
  const raw = (plan: object) => 'Host summary.<!--LT_ROUND_PLAN ' + JSON.stringify(plan) + '-->';
  const grounded = { status: 'continue', question, target: 2, bearing };
  expect(readGroundedModeratorAgenda(raw(grounded), 2)).toEqual({
    status: 'continue', question, reason: bearing, reference: { target: 2, bearing },
  });
  for (const target of [0, 3, 1.2, '2', undefined]) {
    expect(readGroundedModeratorAgenda(raw({ ...grounded, target }), 2)).toEqual({ status: 'pause', question: '' });
  }
  expect(readGroundedModeratorAgenda(raw({ ...grounded, bearing: question }), 2)).toEqual({ status: 'pause', question: '' });
  expect(readGroundedModeratorAgenda(raw({ status: 'chair', question, bearing }), 0)).toEqual({ status: 'chair', question, reason: bearing });
});

it('bounds legacy or fractional round budgets before allocating turns', () => {
  expect([2.5, -5, 100, Number.NaN, Infinity, null, '3'].map(roundtableBudget))
    .toEqual([2, 1, 10, 10, 10, 10, 10]);
});

it('ignores summaries between rounds and within a round when numbering openers', () => {
  const ids = ['socrates', '__moderator__', '__summarize__', '__summarize__', 'taleb', '__summarize__', 'munger'];
  expect([...getRoundOpeners(ids.map(characterId => ({ role: 'character', characterId })))])
    .toEqual([[0, 1], [4, 2]]);
});
