import { getAdapter } from "../../src/adapters/registry";
import type { ChatParams } from "../../src/types";
import { parseSummonReply, suggestCharacters } from '../../src/utils/prompt';

/**
 * The panel is read out of the model's reply, which is NOT guaranteed to be a
 * bare JSON array. These cases are the ones that used to throw a perfectly
 * good answer away.
 */
const CHARS = [
  { id: 'socrates', names: ['Socrates', '苏格拉底'] },
  { id: 'confucius', names: ['Confucius', '孔子'] },
  { id: 'kant', names: ['Immanuel Kant', '伊曼努尔·康德'] },
  { id: 'taleb', names: ['Nassim Taleb', '塔勒布'] },
  { id: 'sun-tzu', names: ['Sun Tzu', '孙子'] },
];

describe('parseSummonReply', () => {
  it('reads a bare JSON array of ids', () => {
    const r = parseSummonReply('["socrates","confucius"]', CHARS);
    expect(r.reason).toBe('ok');
    expect(r.ids).toEqual(['socrates', 'confucius']);
  });

  it('reads an array that follows a sentence', () => {
    const r = parseSummonReply('Here are my picks: ["socrates","confucius"]', CHARS);
    expect(r.ids).toEqual(['socrates', 'confucius']);
  });

  it('does not stop at a bracketed phrase that comes before the answer', () => {
    // The old parser took the FIRST bracket group, read ["urban","rural"] as
    // the panel, and told the user no character matched their topic.
    const r = parseSummonReply(
      'The topic spans ["urban","rural"] issues, so I pick ["socrates","confucius"]',
      CHARS,
    );
    expect(r.reason).toBe('ok');
    expect(r.ids).toEqual(['socrates', 'confucius']);
  });

  it('accepts display names, not just catalogue ids', () => {
    const r = parseSummonReply('["苏格拉底","孔子"]', CHARS);
    expect(r.reason).toBe('ok');
    expect(r.ids).toEqual(['socrates', 'confucius']);
  });

  it('accepts English display names', () => {
    const r = parseSummonReply('["Immanuel Kant","Nassim Taleb"]', CHARS);
    expect(r.ids).toEqual(['kant', 'taleb']);
  });

  it('reads a name decorated with a gloss', () => {
    const r = parseSummonReply('["Socrates (苏格拉底)","孔子（Confucius）"]', CHARS);
    expect(r.ids).toEqual(['socrates', 'confucius']);
  });

  it('skips a non-JSON bracket group and keeps looking', () => {
    const r = parseSummonReply('I think [Socrates] and [Confucius] would work.', CHARS);
    expect(r.reason).toBe('no-list');
  });

  it('reports no-list when the reply carries no list at all', () => {
    const r = parseSummonReply('No suitable characters for this topic.', CHARS);
    expect(r.reason).toBe('no-list');
    expect(r.raw).toBe('No suitable characters for this topic.');
  });

  it('reports no-match when the list names nobody in the catalogue', () => {
    const r = parseSummonReply('["cleopatra","marco-polo"]', CHARS);
    expect(r.reason).toBe('no-match');
    expect(r.ids).toEqual([]);
  });

  it('caps the panel at five', () => {
    const many = Array.from({ length: 9 }, (_, i) => `c${i}`);
    const r = parseSummonReply(JSON.stringify(many), many.map((id) => ({ id })));
    expect(r.ids).toHaveLength(5);
  });

  it('de-duplicates a list that names the same character twice', () => {
    const r = parseSummonReply('["socrates","Socrates","苏格拉底"]', CHARS);
    expect(r.ids).toEqual(['socrates']);
  });
});

const charter = {
  goal: 'Find a sustainable revenue path for open-source work',
  deliverable: 'One testable paid offer',
  question: 'Who has a costly problem worth paying to solve?',
  seats: [
    { id: 'taleb', contribution: 'Set a limit on downside and time' },
    { id: 'confucius', contribution: 'Test the limits of maintenance obligations' },
    { id: 'socrates', contribution: 'Test if adoption actually implies willingness to pay' },
  ],
};

it('validates the opening charter and keeps its ordered, distinct assignments', () => {
  expect(parseSummonReply(JSON.stringify(charter), CHARS)).toMatchObject({
    ids: ['taleb', 'confucius', 'socrates'], brief: charter,
  });
  expect(parseSummonReply(JSON.stringify({
    ...charter, seats: [{ id: 'invented', contribution: 'Invalid' }, charter.seats[0]],
  }), CHARS).brief).toBeUndefined();
  expect(parseSummonReply('Mention ["Socrates"], final panel ["taleb","confucius"]', CHARS).ids).toEqual(['taleb', 'confucius']);
});

it('uses the supplied catalogue evidence and prepares the charter in a single request', async () => {
  const adapter = getAdapter('deepseek')!;
  const requests: ChatParams[] = [];
  const result = await suggestCharacters('I have many open-source projects and no revenue.', {
    adapter: { ...adapter, chat: async function* (params) {
      requests.push(params);
      yield JSON.stringify(charter);
    } },
    apiKey: 'offline-test',
    model: 'fake',
    corsProxy: '',
    lang: 'en',
    thinkingLevel: 'auto',
  }, [
    { ...CHARS[0], domain: 'philosophy', lens: 'Test a premise with a counterexample' },
    { ...CHARS[1], domain: 'philosophy', lens: 'What obligations can I fulfill?' },
    { ...CHARS[3], domain: 'finance', lens: 'Where is the downside concentrated?' },
  ], undefined, true);
  expect(result.brief).toEqual(charter);
  expect(requests).toHaveLength(1);
  expect(requests[0].messages[0].content).toContain('same session you will later moderate');
  expect(requests[0].messages[1].content).toContain('taleb | finance | Nassim Taleb | Where is the downside concentrated?');
});
