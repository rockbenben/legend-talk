import { renderHook, act } from '@testing-library/react';
import { useRoundtable } from '../../src/hooks/useRoundtable';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';
import type { ChatParams, Message } from '../../src/types';
import { MODERATOR_SYSTEM_PROMPT, ROUNDTABLE_SUFFIX } from '../../src/utils/prompt';

beforeEach(() => {
  useConversationStore.setState(useConversationStore.getInitialState());
  useSettingsStore.setState(useSettingsStore.getInitialState());
  localStorage.clear();
});

function mockAdapter() {
  const requests: ChatParams['messages'][] = [];
  const mockChat = async function* ({ messages }: ChatParams) {
    requests.push(messages);
    yield 'Response ' + requests.length;
    if (messages[0]?.content.includes(MODERATOR_SYSTEM_PROMPT)) {
      yield '<!--LT_ROUND_PLAN {"status":"continue","question":"What remains to verify after checkpoint ' +
        requests.length + '?","reason":"The next test matters.","target":1,"bearing":"It tests the deciding condition for the chair’s original question.","speakers":[]}-->';
    }
  };
  vi.spyOn(registry, 'getAdapter').mockReturnValue({
    id: 'openai',
    name: 'OpenAI',
    models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
    chat: mockChat,
  });
  useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
  return requests;
}

const adaptiveRoster = ['socrates', 'munger', 'feynman', 'nietzsche', 'taleb'];

function mockAdaptiveModerator(plans: string[]) {
  const requests: ChatParams['messages'][] = [];
  let moderated = 0;
  const mockChat = async function* ({ messages }: ChatParams) {
    requests.push(messages);
    if (!messages[0]?.content.includes(MODERATOR_SYSTEM_PROMPT)) {
      yield 'A concrete claim.';
      return;
    }
    yield 'A visible synthesis and open question.\n';
    const plan = plans[moderated++];
    if (plan) {
      yield '<!--LT_ROUND';
      yield '_PLAN ' + plan;
      yield '-->';
    }
  };
  vi.spyOn(registry, 'getAdapter').mockReturnValue({
    id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-4o', name: 'GPT-4o' }], chat: mockChat,
  });
  useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
  return requests;
}

const bearing = 'The result distinguishes the alternatives in the original question.';
const propose = (speakers: string[], question = 'Who pays for maintenance?') =>
  JSON.stringify({ status: 'continue', speakers, question, target: 1, bearing });

describe('adaptive roundtables', () => {
  it('seats everyone first and only calls the selected lead and challenger after synthesis', async () => {
    const requests = mockAdaptiveModerator([propose(['munger', 'feynman']), propose(['socrates', 'taleb'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));

    await act(async () => { await result.current.sendMessage(id, 'Should an open-source tool charge?', 2); });
    const messages = store.getConversation(id)!.messages;
    expect(new Set(messages.slice(1, 6).map(m => m.characterId))).toEqual(new Set(adaptiveRoster));
    expect(messages.slice(6).map(m => m.characterId)).toEqual(['__moderator__', 'munger', 'feynman', '__moderator__']);
    expect(requests).toHaveLength(9); // (five speakers and moderator) + (two speakers and moderator)
    expect(messages[6].content).toBe('A visible synthesis and open question.');
    expect(messages[6].roundSelection).toEqual({
      speakers: ['munger', 'feynman'], question: 'Who pays for maintenance?', status: 'continue',
      phase: 'opening', reason: bearing, grounding: { statementId: messages[1].id, bearing },
    });
    expect(requests[6][0].content).toContain('lead with a concrete answer');
    expect(requests[7][0].content).toContain('engage the lead');
    expect(requests[7][requests[7].length - 1]?.content).toContain('Who pays for maintenance?');
    expect(requests.flat().filter(m => m.role !== 'system').every(m => !m.content.includes('LT_ROUND_PLAN'))).toBe(true);
  });

  it('honors a nominated speaker, then defaults back to the persisted suggested roster', async () => {
    mockAdaptiveModerator([propose(['munger', 'feynman']), propose(['socrates', 'taleb'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => { await result.current.sendMessage(id, 'Topic', 1); });
    await act(async () => { await result.current.callOn(id, 'nietzsche'); });
    expect(store.getConversation(id)?.messages.slice(7).map(m => m.characterId)).toEqual(['nietzsche', '__moderator__']);
    await act(async () => { await result.current.addRounds(id, 1); });
    expect(store.getConversation(id)?.messages.slice(-3).map(m => m.characterId)).toEqual(['socrates', 'taleb', '__moderator__']);
  });

  it('falls back without an extra call for fabricated and duplicate IDs', async () => {
    const requests = mockAdaptiveModerator([propose(['not-seated', 'not-seated'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));

    await act(async () => { await result.current.sendMessage(id, 'Clarify the premise.', 2); });
    const ms = store.getConversation(id)!.messages;
    const completed = ms[6].roundSelection;
    expect(completed?.speakers).toHaveLength(2);
    expect(completed?.speakers.every(id => adaptiveRoster.includes(id))).toBe(true);
    expect(ms.slice(7, 9).map(m => m.characterId)).toEqual(completed?.speakers);
    expect(requests).toHaveLength(9);
  });

  it('starts a changed focus with all seated participants and never reuses a stale question', async () => {
    const requests = mockAdaptiveModerator([propose(['munger', 'feynman'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => { await result.current.sendMessage(id, 'An initial topic', 1); });
    await act(async () => { await result.current.sendMessage(id, 'A totally different topic', 1); });
    const before = requests.length;
    await act(async () => { await result.current.callOn(id, 'munger'); });
    expect(requests).toHaveLength(before);
    await act(async () => { await result.current.startFromFocus(id, 1); });
    expect(requests).toHaveLength(before + 6);
    expect(store.getConversation(id)?.messages.slice(-1)[0]?.characterId).toBe('__moderator__');
    expect(requests[before][requests[before].length - 1]?.content).not.toContain('Who pays for maintenance?');
  });

  it('resumes a partially streamed adaptive speech in its existing bubble', async () => {
    let resumeFirst!: () => void;
    const hold = new Promise<void>(r => { resumeFirst = r; });
    let firstChunk!: () => void;
    const chunk = new Promise<void>(r => { firstChunk = r; });
    let calls = 0;
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
      chat: async function* () {
        if (++calls === 1) {
          yield 'A partial speech';
          firstChunk();
          await hold;
        } else {
          yield 'Completed speech';
        }
      },
    });
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));
    let running!: Promise<void>;
    await act(async () => {
      running = result.current.sendMessage(id, 'Topic', 1);
      await chunk;
    });
    const partial = store.getConversation(id)!.messages[1];
    expect(partial.content).toBe('A partial speech');
    expect(partial.roundSpeechComplete).toBeUndefined();
    await act(async () => { result.current.stop(); resumeFirst(); await running; });
    await act(async () => { await result.current.addRounds(id, 1); });
    const messages = store.getConversation(id)!.messages;
    expect(messages).toHaveLength(7);
    expect(messages[1].id).toBe(partial.id);
    expect(messages[1].characterId).toBe(partial.characterId);
    expect(messages[1].content).toBe('Completed speech');
    expect(messages[1].roundSpeechComplete).toBe(true);
    expect(messages[1].roundSelection?.singleRound).toBe(true);
  });

  it('retries a selected challenger without summoning the other observers', async () => {
    mockAdaptiveModerator([propose(['munger', 'feynman'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => { await result.current.sendMessage(id, 'Topic', 2); });
    const index = 8;
    const removed = store.getConversation(id)!.messages[index];
    expect(removed.characterId).toBe('feynman');
    act(() => store.removeMessagesFrom(id, removed.id));
    await act(async () => { await result.current.continueFrom(id, 'feynman', 2); });
    expect(store.getConversation(id)?.messages.slice(index).map(m => m.characterId)).toEqual(['feynman', '__moderator__']);
  });
});

describe('useRoundtable', () => {
  it.each(['stay', 'replace', 'remove', 'replace-retry'] as const)(
    'finishes an interrupted synthesis after the sole guest has spoken (%s)', async action => {
      const store = useConversationStore.getState();
      const id = store.createConversation('roundtable', ['socrates', 'munger', 'taleb']);
      const { result } = renderHook(() => useRoundtable(id));
      const requests: ChatParams['messages'][] = [];
      vi.spyOn(registry, 'getAdapter').mockReturnValue({
        id: 'deepseek', name: 'DeepSeek', models: [{ id: 'test', name: 'Test' }],
        chat: async function* ({ messages }) {
          requests.push(messages);
          if (requests.length === 6) {
            yield 'Unfinished synthesis';
            result.current.stop();
            return;
          }
          if (messages[0].content.includes(MODERATOR_SYSTEM_PROMPT)) {
            yield 'Synthesis<!--LT_ROUND_PLAN ' + propose(['socrates'], 'Question ' + requests.length + '?') + '-->';
          } else {
            yield 'Actual claim ' + requests.length;
          }
        },
      });
      useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
      await act(async () => result.current.sendMessage(id, 'Topic', 1));
      await act(async () => result.current.callOn(id, 'taleb'));
      const before = store.getConversation(id)!.messages;
      const [speech, partial] = before.slice(-2);
      expect(speech).toMatchObject({ characterId: 'taleb', roundSpeechComplete: true });
      expect(partial).toMatchObject({ characterId: '__moderator__', content: 'Unfinished synthesis' });

      if (action.startsWith('replace')) store.replacePanelist(id, 'taleb', 'feynman');
      if (action === 'remove') store.updateCharacters(id, ['socrates', 'munger']);
      if (action === 'replace-retry') {
        store.removeMessagesFrom(id, partial.id);
        await act(async () => result.current.retryModerator(id));
      } else {
        await act(async () => result.current.addRounds(id, 1));
      }

      const after = store.getConversation(id)!;
      expect(after.messages.slice(before.length - 2).map(m => m.characterId)).toEqual(['taleb', '__moderator__']);
      expect(requests).toHaveLength(7);
      expect(requests[6][0].content).toContain(MODERATOR_SYSTEM_PROMPT);
      const prompt = requests[6].slice(1).map(m => m.content).join('\n');
      expect(prompt).toContain('[Statement 1] ' + speech.content);
      expect(prompt).not.toContain('Unfinished synthesis');
      const host = after.messages[before.length - 1];
      expect(host.roundSelection?.grounding?.statementId).toBe(speech.id);
      if (action !== 'replace-retry') expect(host.id).toBe(partial.id);
      if (action.startsWith('replace')) {
        expect(after.pendingPanelists).toContain('feynman');
        await act(async () => result.current.addRounds(id, 1));
        expect(store.getConversation(id)!.messages[before.length].characterId).toBe('feynman');
      }
    },
  );

  it.each(['stay', 'replace', 'remove'] as const)(
    'keeps a sole speaker’s statement when retrying the synthesis after a roster decision (%s)', async action => {
      const requests: ChatParams['messages'][] = [];
      vi.spyOn(registry, 'getAdapter').mockReturnValue({
        id: 'deepseek', name: 'DeepSeek', models: [{ id: 'test', name: 'Test' }],
        chat: async function* ({ messages }) {
          requests.push(messages);
          if (messages[0].content.includes(MODERATOR_SYSTEM_PROMPT)) {
            // The host may recommend the original guest even after a seat change.
            yield 'Synthesis<!--LT_ROUND_PLAN ' + propose(['taleb'], 'Question ' + requests.length + '?') + '-->';
          } else {
            yield 'Actual claim ' + requests.length;
          }
        },
      });
      useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
      const store = useConversationStore.getState();
      const id = store.createConversation('roundtable', ['socrates', 'munger', 'taleb']);
      const { result } = renderHook(() => useRoundtable(id));
      await act(async () => result.current.sendMessage(id, 'Topic', 1));
      await act(async () => result.current.callOn(id, 'taleb'));
      const [speech, host] = store.getConversation(id)!.messages.slice(-2);
      expect(speech.characterId).toBe('taleb');
      expect(host.roundSelection?.grounding?.statementId).toBe(speech.id);

      if (action === 'replace') store.replacePanelist(id, 'taleb', 'feynman');
      if (action === 'remove') store.updateCharacters(id, ['socrates', 'munger']);
      store.removeMessagesFrom(id, host.id);
      await act(async () => result.current.retryModerator(id));
      expect(requests).toHaveLength(7);
      const prompt = requests[6].slice(1).map(m => m.content).join('\n');
      expect(prompt).toContain('[Statement 1] ' + speech.content);
      expect(prompt).not.toContain('[Statement 2]');
      const replay = store.getConversation(id)!;
      const plan = replay.messages.slice(-1)[0].roundSelection;
      expect(plan?.grounding?.statementId).toBe(speech.id);
      expect(plan?.speakers.includes('taleb')).toBe(action === 'stay');

      await act(async () => result.current.addRounds(id, 1));
      const next = store.getConversation(id)!.messages.slice(replay.messages.length, -1);
      expect(next.length).toBeGreaterThan(0);
      expect(next.every(m => replay.characters.includes(m.characterId!))).toBe(true);
    },
  );

  it('retains completed syntheses as background without numbering earlier speeches after refinement', async () => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    store.addMessage(id, 'user', 'Topic', undefined);
    store.addMessage(id, 'character', 'Legacy speech', 'munger');
    store.addMessage(id, 'character', 'Legacy synthesis', '__moderator__');
    const selection = { speakers: ['socrates'], question: 'Which assumption?' };
    store.addMessage(id, 'character', 'Earlier claim', 'socrates', undefined, selection);
    store.addMessage(id, 'character', 'Completed synthesis', '__moderator__', undefined, selection);
    store.addMessage(id, 'character', 'Interrupted round claim', 'socrates', undefined, selection);
    store.addMessage(id, 'character', 'Unfinished synthesis', '__moderator__');
    await act(async () => result.current.sendMessage(id, 'Focus on cost'));
    await act(async () => result.current.startFromFocus(id, 1, 'refine'));
    const host = requests[requests.length - 1].map(m => m.content).join('\n');
    expect(host).toContain('Legacy synthesis');
    expect(host).toContain('Completed synthesis');
    expect(host).not.toMatch(/Unfinished synthesis|Interrupted round claim|Earlier claim|Legacy speech/);
    expect(host).toContain('[Statement 1] Response 1');
  });

  it.each(['resume', 'refine', 'replace', 'refine-with-summary'] as const)(
    'grounds the moderator in the current round after an interrupted synthesis (%s)', async mode => {
      const store = useConversationStore.getState();
      const id = store.createConversation('roundtable', ['socrates', 'munger']);
      const { result } = renderHook(() => useRoundtable(id));
      const requests: ChatParams['messages'][] = [];
      vi.spyOn(registry, 'getAdapter').mockReturnValue({
        id: 'deepseek', name: 'DeepSeek', models: [{ id: 'test', name: 'Test' }],
        chat: async function* ({ messages }: ChatParams) {
          requests.push(messages);
          if (requests.length === 3) {
            yield 'Unfinished synthesis';
            result.current.stop();
            return;
          }
          if (messages[0].content.includes(MODERATOR_SYSTEM_PROMPT)) {
            yield 'Host reply<!--LT_ROUND_PLAN ' + propose(['munger']) + '-->';
          } else {
            yield 'Claim number ' + requests.length;
          }
        },
      });
      useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
      await act(async () => result.current.sendMessage(id, 'Topic'));
      const interrupted = store.getConversation(id)!.messages[3];
      expect(interrupted.content).toBe('Unfinished synthesis');
      expect(interrupted.roundSelection).toBeUndefined();
      if (mode !== 'refine') store.addMessage(id, 'character', 'Explicit summary', '__summarize__');
      if (mode === 'resume') {
        await act(async () => result.current.addRounds(id, 1));
      } else {
        await act(async () => result.current.sendMessage(id, 'Evaluate only the revised figures'));
        await act(async () => result.current.startFromFocus(id, 1, mode === 'replace' ? 'replace' : 'refine'));
      }

      const messages = store.getConversation(id)!.messages;
      const host = messages.filter(m => m.characterId === '__moderator__').slice(-1)[0];
      const first = mode === 'resume' ? 1 : 4;
      const source = messages.find(m => m.id === host.roundSelection?.grounding?.statementId);
      expect(source?.content).toBe('Claim number ' + first);
      const prompt = requests[requests.length - 1].map(m => m.content).join('\n');
      expect(prompt).toContain('[Statement 1] Claim number ' + first);
      expect(prompt).toContain('[Statement 2] Claim number ' + (first + 1));
      expect(prompt).not.toContain('[Statement 3]');
      expect(requests.slice(3).flat().map(m => m.content).join('\n')).not.toMatch(/Unfinished synthesis|Explicit summary/);
    },
  );

  it.each(['socrates', '__moderator__'])('resumes an interrupted %s in place after explicit summaries', async speaker => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    const selection = { phase: 'opening' as const, speakers: ['socrates', 'munger'], question: '' };
    store.addMessage(id, 'user', 'Topic', undefined);
    const isHost = speaker === '__moderator__';
    if (isHost) {
      for (const guest of selection.speakers) {
        const msg = store.addMessage(id, 'character', 'Original statement by ' + guest, guest, undefined, selection);
        store.completeRoundSpeech(id, msg);
      }
    }
    const partial = store.addMessage(id, 'character', 'Interrupted fragment', speaker, undefined, isHost ? undefined : selection);
    const summaries = ['First summary', 'Second summary'].map(text => store.addMessage(id, 'character', text, '__summarize__'));
    await act(async () => result.current.addRounds(id, 1));
    const messages = store.getConversation(id)!.messages;
    const host = requests[requests.length - 1].slice(1).map(m => m.content).join('\n');
    expect(requests).toHaveLength(isHost ? 1 : 3);
    expect(host).toContain(isHost ? 'Original statement by socrates' : 'Response 1');
    expect(host).toContain(isHost ? 'Original statement by munger' : 'Response 2');
    expect(host).not.toMatch(/Interrupted fragment|First summary|Second summary/);
    expect(messages.filter(m => m.characterId === speaker).map(m => m.id)).toEqual([partial]);
    expect(messages.find(m => m.id === partial)?.content).toBe('Response 1');
    expect(messages.filter(m => m.characterId === '__summarize__').map(m => m.id)).toEqual(summaries);
    expect(messages.find(m => m.characterId === '__moderator__')?.roundSelection?.status).toBe('continue');
  });

  it.each(['stop', 'error'])('restores the manual limit after %s before the first token and import', async outcome => {
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    let calls = 0;
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'deepseek', name: 'DeepSeek', models: [{ id: 'test', name: 'Test' }],
      chat: async function* ({ messages }: ChatParams) {
        calls++;
        if (calls === 1) {
          yield 'Partial opening';
          result.current.stop();
          return;
        }
        if (calls === 2) {
          if (outcome === 'error') throw new Error('Failed before first token');
          result.current.stop();
          return;
        }
        yield 'Replay';
        if (messages[0].content.includes(MODERATOR_SYSTEM_PROMPT)) {
          yield '<!--LT_ROUND_PLAN ' + propose(['munger']) + '-->';
        }
      },
    });
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
    await act(async () => result.current.sendMessage(id, 'Topic'));
    await act(async () => result.current.addRounds(id, 1));
    const copyId = id + '-imported';
    const saved = JSON.parse(localStorage.getItem('legend-talk-conversations')!).state.conversations[0];
    expect(store.importConversations([{ ...saved, id: copyId }])).toBe(1);
    const first = store.getConversation(copyId)!.messages[1];
    expect(first.roundSelection?.singleRound).toBe(true);
    expect(first.roundSpeechComplete).toBeUndefined();
    store.removeMessagesFrom(copyId, first.id);
    await act(async () => result.current.continueFrom(copyId, 'socrates', undefined, first.roundSelection));
    expect(store.getConversation(copyId)!.messages.slice(1).map(m => m.characterId))
      .toEqual(['socrates', 'munger', '__moderator__']);
  });

  it.each(['stop', 'error', 'success'] as const)('keeps the manual limit when replaying a resumed speech after %s', async outcome => {
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    let calls = 0;
    let beforeFirstToken: Message | undefined;
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'deepseek', name: 'DeepSeek', models: [{ id: 'test', name: 'Test' }],
      chat: async function* ({ messages }: ChatParams) {
        calls++;
        if (calls === 2) {
          const saved = JSON.parse(localStorage.getItem('legend-talk-conversations')!);
          beforeFirstToken = saved.state.conversations[0].messages[1];
        }
        yield 'Speech ' + calls;
        if (calls === 1 || (calls === 2 && outcome === 'stop')) {
          result.current.stop();
          return;
        }
        if (calls === 2 && outcome === 'error') throw new Error('Interrupted stream');
        if (messages[0].content.includes(MODERATOR_SYSTEM_PROMPT)) {
          yield '<!--LT_ROUND_PLAN ' + propose(['munger']) + '-->';
        }
      },
    });
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
    await act(async () => result.current.sendMessage(id, 'Topic'));
    const original = store.getConversation(id)!.messages[1];
    expect(original.roundSelection?.singleRound).toBeUndefined();
    await act(async () => result.current.addRounds(id, 1));
    const first = store.getConversation(id)!.messages[1];
    expect(first.id).toBe(original.id);
    expect(first.content).toBe('Speech 2');
    expect(first.roundSpeechComplete).toBe(outcome === 'success' ? true : undefined);
    if (outcome === 'error') expect(result.current.error).toContain('Interrupted stream');
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, 'socrates', undefined, first.roundSelection));
    const replay = store.getConversation(id)!.messages.slice(1);
    expect(replay.map(m => m.characterId)).toEqual(['socrates', 'munger', '__moderator__']);
    expect(replay[2].roundSelection?.status).toBe('continue');
    expect(beforeFirstToken?.id).toBe(original.id);
    expect(beforeFirstToken?.roundSelection?.singleRound).toBe(true);
    expect(beforeFirstToken?.roundSpeechComplete).toBeUndefined();
  });

  it('keeps an imported manual exchange to one round when retrying the challenger then the lead', async () => {
    const followUp = propose(['socrates'], 'What changes?');
    mockAdaptiveModerator([propose(['munger', 'taleb']), followUp, followUp, followUp]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', 1));
    const start = store.getConversation(id)!.messages.length;
    await act(async () => result.current.addRounds(id, 1));
    const copyId = id + '-imported';
    const copy = { ...store.getConversation(id)!, id: copyId };
    expect(store.importConversations(JSON.parse(JSON.stringify([copy])))).toBe(1);
    for (const index of [start + 1, start]) {
      const speech = store.getConversation(copyId)!.messages[index];
      store.removeMessagesFrom(copyId, speech.id);
      await act(async () => result.current.continueFrom(copyId, speech.characterId!, undefined, speech.roundSelection));
      const replay = store.getConversation(copyId)!.messages.slice(start);
      expect(replay.map(m => m.characterId)).toEqual(['munger', 'taleb', '__moderator__']);
      expect(replay[2].roundSelection?.status).toBe('continue');
    }
  });

  it.each([false, true])('keeps a manual continuation to one round on retry (automatic pause: %s)', async automaticPause => {
    const next = propose(['munger']);
    const later = propose(['feynman'], 'What changes the recommendation?');
    const requests = mockAdaptiveModerator(automaticPause ? [next, next, later, later] : [next, later, later]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', automaticPause ? undefined : 1));
    const index = store.getConversation(id)!.messages.length;
    expect(index).toBe(automaticPause ? 9 : 7);
    await act(async () => result.current.addRounds(id, 1));
    const original = store.getConversation(id)!.messages.slice(index);
    expect(original.map(m => m.characterId)).toEqual(['munger', '__moderator__']);
    const before = requests.length;
    store.removeMessagesFrom(id, original[0].id);
    await act(async () => result.current.continueFrom(id, 'munger', undefined, original[0].roundSelection));
    const replay = store.getConversation(id)!.messages.slice(index);
    expect(replay.map(m => m.characterId)).toEqual(['munger', '__moderator__']);
    expect(requests).toHaveLength(before + 2);
    expect(replay[0].roundSelection).toMatchObject({ singleRound: true, grounding: original[0].roundSelection?.grounding });
    expect(replay[1].roundSelection?.status).toBe('continue');
    await act(async () => result.current.addRounds(id, 1));
    expect(store.getConversation(id)!.messages.slice(-2).map(m => m.characterId)).toEqual(['feynman', '__moderator__']);
  });

  it.each([false, true])('restores the edited prior objective after importing and reopening a second replacement (extra input: %s)', async extra => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Ancient objective', 1));
    await act(async () => result.current.sendMessage(id, 'Original draft'));
    store.updateMessageContent(id, store.getConversation(id)!.messages[5].id, 'Edited objective');
    await act(async () => result.current.startFromFocus(id, 1, 'replace'));
    await act(async () => result.current.sendMessage(id, 'Other direction'));
    const intervention = store.getConversation(id)!.messages.slice(-2)[0];
    await act(async () => result.current.startFromFocus(id, 1, 'replace'));
    store.setPanelTasks(id, [{ id: 'socrates', task: 'Only for the replacement' }]);
    const copyId = id + '-imported';
    const copy = { ...store.getConversation(id)!, id: copyId };
    expect(store.importConversations(JSON.parse(JSON.stringify([copy])))).toBe(1);
    act(() => result.current.retryFromIntervention(copyId, intervention.id));
    if (extra) await act(async () => result.current.sendMessage(copyId, 'Additional constraint'));
    store.addMessage(copyId, 'character', 'Tail summary', '__summarize__');
    const before = requests.length;
    await act(async () => result.current.startFromFocus(copyId, 1, 'refine'));
    const replay = requests.slice(before);
    expect(replay).toHaveLength(3);
    for (const request of replay) {
      const prompt = request.map(m => m.content).join('\n');
      expect(prompt).toContain('Edited objective');
      expect(prompt).toContain('Other direction');
      if (extra) expect(prompt).toContain('Additional constraint');
      expect(prompt).not.toMatch(/Ancient objective|Only for the replacement|Original draft/);
    }
  });

  it.each([false, true])('reopens a replacement as a refinement of the original goal (extra input: %s)', async extra => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Original objective', 1));
    await act(async () => result.current.sendMessage(id, 'Alternative direction'));
    const intervention = store.getConversation(id)!.messages[4];
    await act(async () => result.current.startFromFocus(id, 1, 'replace'));
    const task = 'Only for the replacement';
    store.setPanelTasks(id, [{ id: 'socrates', task }]);
    act(() => result.current.retryFromIntervention(id, intervention.id));
    const reopened = store.getConversation(id)!;
    if (extra) await act(async () => result.current.sendMessage(id, 'Additional constraint'));
    const before = requests.length;
    await act(async () => result.current.startFromFocus(id, 1, 'refine'));
    const replay = requests.slice(before);
    expect(replay).toHaveLength(3);
    for (const request of replay) {
      const prompt = request.map(m => m.content).join('\n');
      expect(prompt).toContain('Original objective');
      expect(prompt).toContain('Alternative direction');
      if (extra) expect(prompt).toContain('Additional constraint');
      expect(prompt).not.toContain(task);
    }
    expect(reopened.messages[4]).toEqual(intervention);
    expect(reopened.panelTasks).toBeUndefined();
  });

  it.each(['', 'Which detail?'])('keeps imported nominations to one round after replacing the nominee (question: "%s")', async question => {
    const followUp = propose(['feynman'], 'What changes?');
    mockAdaptiveModerator([propose(['munger']), followUp, followUp]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', 1));
    await act(async () => result.current.callOn(id, 'taleb', question));
    const copyId = id + '-imported';
    const copy = { ...store.getConversation(id)!, id: copyId };
    expect(store.importConversations(JSON.parse(JSON.stringify([copy])))).toBe(1);
    const index = copy.messages.length - 2;
    const first = store.getConversation(copyId)!.messages[index];
    expect(first.characterId).toBe('taleb');
    store.replacePanelist(copyId, 'taleb', 'adam-smith');
    store.removeMessagesFrom(copyId, first.id);
    await act(async () => result.current.continueFrom(copyId, 'taleb', undefined, first.roundSelection));
    const replay = store.getConversation(copyId)!.messages.slice(index);
    expect(replay.filter(m => m.characterId === '__moderator__')).toHaveLength(1);
    expect(replay.some(m => m.characterId === 'taleb')).toBe(false);
    expect(replay[replay.length - 1].roundSelection?.status).toBe('continue');
  });

  it.each(['', 'Which risk matters most?'])('keeps a nomination to one round on default retry (question: "%s")', async question => {
    const followUp = propose(['feynman'], 'What changes the recommendation?');
    const requests = mockAdaptiveModerator([propose(['munger']), followUp, followUp]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', 1));
    await act(async () => result.current.callOn(id, 'taleb', question));
    const original = store.getConversation(id)!.messages;
    const first = original[original.length - 2];
    expect(first.characterId).toBe('taleb');
    expect(original[original.length - 1].roundSelection?.status).toBe('continue');
    const before = requests.length;
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, 'taleb', undefined, first.roundSelection));
    const replay = store.getConversation(id)!.messages.slice(original.length - 2);
    expect(replay.map(m => m.characterId)).toEqual(['taleb', '__moderator__']);
    expect(requests).toHaveLength(before + 2);
    expect(replay[1].roundSelection?.status).toBe('continue');
    await act(async () => result.current.addRounds(id, 1));
    expect(store.getConversation(id)!.messages.slice(-2).map(m => m.characterId)).toEqual(['feynman', '__moderator__']);
  });

  it('excludes later guest tasks from both guest and host prompts when rewinding across topics', async () => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'History of Rome', 1));
    const first = store.getConversation(id)!.messages[1];
    await act(async () => result.current.sendMessage(id, 'Launch a product'));
    await act(async () => result.current.startFromFocus(id, 1, 'replace'));
    const task = 'Estimate launch costs';
    store.setPanelTasks(id, [{ id: 'socrates', task }]);
    const before = requests.length;
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, 'socrates', 1, first.roundSelection));
    const replay = requests.slice(before);
    expect(replay).toHaveLength(3);
    expect(replay.map(req => req.some(m => m.content.includes(task)))).toEqual([false, false, false]);
    expect(store.getConversation(id)!.panelTasks).toBeUndefined();
  });

  it('keeps the saved opening order without restoring a departed first speaker', async () => {
    mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', 1));
    const first = store.getConversation(id)!.messages[1];
    store.replacePanelist(id, first.characterId!, 'adam-smith');
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, first.characterId!, 1, first.roundSelection));
    const replay = store.getConversation(id)!.messages.slice(1, -1);
    expect(replay.map(m => m.characterId)).toEqual(first.roundSelection!.speakers.slice(1));
  });

  it('retries the first shuffled speaker in the original opening order', async () => {
    mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger', 'taleb']);
    const { result } = renderHook(() => useRoundtable(id));
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      await act(async () => result.current.sendMessage(id, 'Topic', 1));
    } finally {
      random.mockRestore();
    }
    const first = store.getConversation(id)!.messages[1];
    expect(first.roundSelection?.speakers).toEqual(['munger', 'taleb', 'socrates']);
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, first.characterId!, 1, first.roundSelection));
    const replay = store.getConversation(id)!.messages.slice(1, 4);
    expect(replay.map(m => m.characterId)).toEqual(first.roundSelection?.speakers);
    expect(replay[0].roundSelection).toEqual(first.roundSelection);
  });

  it('retries a nomination without restoring the moderator’s proposed guests', async () => {
    mockAdaptiveModerator([propose(['munger', 'feynman'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', adaptiveRoster);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Topic', 1));
    await act(async () => result.current.callOn(id, 'taleb'));
    const first = store.getConversation(id)!.messages[7];
    store.removeMessagesFrom(id, first.id);
    await act(async () => result.current.continueFrom(id, 'taleb', 2, first.roundSelection));
    const replay = store.getConversation(id)!.messages.slice(7);
    expect(replay.map(m => m.characterId)).toEqual(['taleb', '__moderator__']);
    expect(replay[0].roundSelection).toEqual(first.roundSelection);
  });

  it.each(['replace', 'refine'] as const)('restores the edited %s agenda on rewind after a later intervention', async mode => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Original topic', 1));
    await act(async () => result.current.sendMessage(id, 'Draft wording'));
    store.updateMessageContent(id, store.getConversation(id)!.messages[5].id, 'Edited objective');
    await act(async () => result.current.startFromFocus(id, 1, mode));
    const first = store.getConversation(id)!.messages[6];
    await act(async () => result.current.sendMessage(id, 'Later intervention'));
    store.removeMessagesFrom(id, first.id);
    const before = requests.length;
    await act(async () => result.current.continueFrom(id, first.characterId!, 1, first.roundSelection));
    const replay = requests.slice(before);
    expect(replay).toHaveLength(3);
    for (const request of replay) {
      const prompt = request.slice(1).map(m => m.content).join('\n');
      expect(prompt).toContain('Edited objective');
      expect(prompt.includes('Original topic')).toBe(mode === 'refine');
      expect(prompt).not.toMatch(/Draft wording|Later intervention/);
    }
  });

  it.each(['refine', 'replace'] as const)('starts a pending %s focus after summaries', async mode => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    store.addMessage(id, 'user', 'Original goal', undefined);
    await act(async () => { await result.current.sendMessage(id, 'Budget limit'); });
    store.addMessage(id, 'character', 'Summary', '__summarize__');
    store.addMessage(id, 'character', 'Another summary', '__summarize__');
    await act(async () => { await result.current.startFromFocus(id, 1, mode); });
    expect(requests).toHaveLength(3);
    expect(requests[0][1].content).toContain('Budget limit');
    expect(requests[0][1].content.includes('Original goal')).toBe(mode === 'refine');
    expect(store.getConversation(id)!.messages[1].focusMode).toBe(mode);
  });

  it('keeps an edited pending draft through another intervention and retry', async () => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(id));
    const messages = () => store.getConversation(id)!.messages;
    store.addMessage(id, 'user', 'Old agenda', undefined);
    await act(async () => { await result.current.sendMessage(id, 'One week'); });
    store.updateMessageContent(id, messages()[2].id, 'Two weeks');
    store.addMessage(id, 'character', 'Summary', '__summarize__');
    await act(async () => { await result.current.sendMessage(id, 'One team'); });
    const expected = 'Two weeks\n\nOne team';
    expect(messages().slice(-1)[0].content).toBe(expected);
    const intervention = messages().slice(-2)[0];
    await act(async () => { await result.current.startFromFocus(id, 1, 'replace'); });
    expect(requests[0][1].content).toContain(expected);
    act(() => result.current.retryFromIntervention(id, intervention.id));
    expect(messages().slice(-1)[0].content).toBe(expected);
  });

  it('shuffles full openings and snapshots the actual order without changing seats', async () => {
    mockAdapter();
    const store = useConversationStore.getState();
    const seats = ['socrates', 'munger', 'taleb'];
    const id = store.createConversation('roundtable', seats);
    const { result } = renderHook(() => useRoundtable(id));
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      await act(async () => { await result.current.sendMessage(id, 'Topic', 1); });
      await act(async () => { await result.current.sendMessage(id, 'New topic'); });
      await act(async () => { await result.current.startFromFocus(id, 1, 'replace'); });
    } finally {
      random.mockRestore();
    }
    const conv = store.getConversation(id)!;
    expect(conv.characters).toEqual(['socrates', 'munger', 'taleb']);
    const order = ['munger', 'taleb', 'socrates'];
    const speeches = conv.messages.filter(m => m.roundSpeechComplete);
    expect(speeches.map(m => m.characterId)).toEqual([...order, ...order]);
    for (const speech of speeches) expect(speech.roundSelection?.speakers).toEqual(order);
  });

  it.each([
    { format: 'legacy', checkpoint: undefined, expected: ['socrates', 'munger', 'feynman'] },
    { format: 'routed', checkpoint: { speakers: ['socrates', 'munger'], question: 'Next?' }, expected: ['socrates', 'feynman'] },
  ])('uses $format moderation boundaries when the roster grew after a completed round', async ({ checkpoint, expected }) => {
    mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    store.addMessage(id, 'user', 'Topic', undefined);
    store.addMessage(id, 'character', 'Previous speech', 'socrates');
    store.addMessage(id, 'character', 'Previous response', 'munger');
    store.addMessage(id, 'character', 'Previous synthesis', '__moderator__', undefined, checkpoint);
    store.updateCharacters(id, ['socrates', 'munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.continueFrom(id, 'socrates', 2));
    expect(store.getConversation(id)?.messages.slice(4).map(m => m.characterId))
      .toEqual([...expected, '__moderator__']);
  });
  it('runs multiple rounds with moderator synthesis', async () => {
    mockAdapter();

    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'How to think clearly?', 2);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // This deliberately launches a two-round internal test job.
    expect(conv.messages).toHaveLength(7);
    expect(conv.messages[0].role).toBe('user');
    // Round 1
    expect(conv.messages[1].characterId).toBe('socrates');
    expect(conv.messages[2].characterId).toBe('munger');
    expect(conv.messages[3].characterId).toBe('__moderator__');
    // Round 2
    expect(conv.messages[4].characterId).toBe('socrates');
    expect(conv.messages[5].characterId).toBe('munger');
    expect(conv.messages[6].characterId).toBe('__moderator__');
  });

  it('caps repeated requests at a maximum of ten automatic rounds', async () => {
    mockAdapter();

    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'Topic');
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // 1 user + (2 guests + 1 moderator) * 10 rounds.
    expect(conv.messages).toHaveLength(31);
  });

  it('second user message triggers focus card; chair starts to run rounds', async () => {
    const requests = mockAdapter();

    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'First topic', 1);
    });

    const after1 = useConversationStore.getState().getConversation(convId)!;
    // 1 user + 2 chars + 1 moderator = 4
    expect(after1.messages).toHaveLength(4);
    expect(result.current.isGenerating).toBe(false);

    // Second message: director intervention. sendMessage adds user + focus but does NOT run rounds.
    await act(async () => {
      await result.current.sendMessage(convId, 'Second topic', 1);
    });

    const after2 = useConversationStore.getState().getConversation(convId)!;
    // 4 existing + 1 user + 1 focus marker = 6; rounds not yet run
    expect(after2.messages).toHaveLength(6);
    expect(after2.messages[4].role).toBe('user');
    expect(after2.messages[4].content).toBe('Second topic');
    expect(after2.messages[5].characterId).toBe('__focus__');
    expect(result.current.isGenerating).toBe(false);

    // The chair edits the draft before starting the next round.
    useConversationStore.getState().updateMessageContent(convId, after2.messages[5].id, 'Edited focus');
    await act(async () => {
      await result.current.startFromFocus(convId, 1);
    });

    const after3 = useConversationStore.getState().getConversation(convId)!;
    // 6 existing + 2 chars + 1 moderator = 9
    expect(after3.messages).toHaveLength(9);
    expect(after3.messages[6].characterId).toBe('socrates');
    expect(after3.messages[7].characterId).toBe('munger');
    expect(after3.messages[8].characterId).toBe('__moderator__');

    for (const [index, messages] of requests.entries()) {
      const focus = index < 3 ? 'First topic' : 'Edited focus';
      expect(messages[1].role).toBe('user');
      expect(messages[1].content.startsWith(focus)).toBe(true);
      const transcript = messages.map(m => m.content).join('\n');
      expect(transcript.split(focus)).toHaveLength(2);
      if (index >= 3) expect(transcript).not.toMatch(/First topic|Second topic/);
      const system = messages[0].content;
      if (index % 3 === 2) {
        expect(system).toContain(MODERATOR_SYSTEM_PROMPT);
        expect(system).not.toContain(ROUNDTABLE_SUFFIX);
      } else {
        expect(system).toContain(ROUNDTABLE_SUFFIX);
      }
    }
  });

  it('regenerate continues from character with moderator', async () => {
    mockAdapter();

    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    // Pre-populate: user message + one message from each character, then retry
    // munger (ChatView removes the retried message before calling continueFrom)
    useConversationStore.getState().addMessage(convId, 'user', 'How to think clearly?', undefined);
    useConversationStore.getState().addMessage(convId, 'character', 'Socrates says...', 'socrates');
    const mungerMsgId = useConversationStore.getState().addMessage(convId, 'character', 'Munger says...', 'munger');
    useConversationStore.getState().removeMessagesFrom(convId, mungerMsgId);

    await act(async () => {
      await result.current.continueFrom(convId, 'munger', 1);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // user + socrates + regenerated munger + moderator = 4 messages
    expect(conv.messages).toHaveLength(4);
    expect(conv.messages[2].characterId).toBe('munger');
    expect(conv.messages[3].characterId).toBe('__moderator__');
  });

  it('retry mid-round respects shuffled speaking order (no duplicate or skipped speakers)', async () => {
    mockAdapter();

    // conv.characters order is [socrates, munger, taleb], but the round was
    // shuffled to [taleb, socrates, munger]. Retrying socrates must regenerate
    // socrates + munger — not re-run taleb (duplicate) or skip munger.
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger', 'taleb']);
    const { result } = renderHook(() => useRoundtable(convId));

    useConversationStore.getState().addMessage(convId, 'user', 'Topic', undefined);
    useConversationStore.getState().addMessage(convId, 'character', 'Taleb spoke first...', 'taleb');
    const socMsgId = useConversationStore.getState().addMessage(convId, 'character', 'Socrates...', 'socrates');
    useConversationStore.getState().removeMessagesFrom(convId, socMsgId);

    await act(async () => {
      await result.current.continueFrom(convId, 'socrates', 1);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    const speakers = conv.messages.filter((m) => m.role === 'character').map((m) => m.characterId);
    // taleb (kept) + socrates + munger + moderator — each speaker exactly once
    expect(speakers).toEqual(['taleb', 'socrates', 'munger', '__moderator__']);
  });

  it('retrying a removed participant regenerates the rest of the round instead of doing nothing', async () => {
    mockAdapter();

    // taleb spoke in round 1, then was removed from the roundtable. ChatView
    // deletes the retried message before calling continueFrom — a silent early
    // return here would leave the conversation truncated with no regeneration.
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    useConversationStore.getState().addMessage(convId, 'user', 'Topic', undefined);
    useConversationStore.getState().addMessage(convId, 'character', 'Socrates...', 'socrates');
    const talebMsgId = useConversationStore.getState().addMessage(convId, 'character', 'Taleb...', 'taleb');
    useConversationStore.getState().removeMessagesFrom(convId, talebMsgId);

    await act(async () => {
      await result.current.continueFrom(convId, 'taleb', 1);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    const speakers = conv.messages.filter((m) => m.role === 'character').map((m) => m.characterId);
    // socrates (kept) + munger (regenerated) + moderator — round completed
    expect(speakers).toEqual(['socrates', 'munger', '__moderator__']);
  });

  it('persists the user message and surfaces an error when no API key is configured', async () => {
    // No mockAdapter / API key — resolveProvider() returns null
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'Topic', 1);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].content).toBe('Topic');
    expect(result.current.error).toBeTruthy();
  });
});

it('carries the opening charter into expert briefs and closes on the original task', async () => {
  const requests = mockAdaptiveModerator([propose(['taleb', 'munger'], 'What is the cheapest credible validation?')]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', [], undefined, undefined, 'adaptive');
  const charter = {
    goal: 'Earn sustainable open-source income',
    deliverable: 'One testable paid offer',
    question: 'Who would pay for a specific result?',
    seats: [
      { id: 'socrates', contribution: 'Test willingness to pay' },
      { id: 'munger', contribution: 'Design the offer' },
      { id: 'taleb', contribution: 'Limit the downside' },
    ],
  };
  store.updateCharacters(id, charter.seats.map(seat => seat.id), charter);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'I made many open-source projects and have no income', 2); });
  const messages = store.getConversation(id)!.messages;
  expect(messages.slice(4).map(m => m.characterId)).toEqual(['__moderator__', 'taleb', 'munger', '__moderator__']);
  for (const seat of charter.seats) {
    const index = messages.slice(1, 4).findIndex(m => m.characterId === seat.id);
    const prompt = requests[index].map(m => m.content).join('\n');
    expect(prompt).toContain(seat.contribution);
    expect(prompt).toContain(charter.question);
  }
  expect(requests[3][0].content).toContain('Design the offer');
  expect(requests[3][1].content).toContain(charter.deliverable);
  expect(requests[6][0].content).toContain('last scheduled round of this batch');
  expect(requests[6][0].content).not.toContain('Name one angle of the question that remains unexplored');
  expect(requests[6][0].content).toContain('LT_ROUND_PLAN');
  expect(requests[6][1].content).toContain('I made many open-source projects and have no income');
  expect(requests[6][1].content).toContain('What is the cheapest credible validation?');
  expect(store.getConversation(store.branchConversation(id, messages[4].id))?.roundtableBrief).toEqual(charter);
});

const checkpoint = (status: 'continue' | 'chair' | 'done', question = '', speakers: string[] = []) =>
  JSON.stringify({ status, question, reason: 'The answer changes the paid pilot.', speakers, bearing,
    ...(status === 'continue' && { target: 1 }) });

it('resumes the exact saved issue after a batch and pauses when the chair must answer', async () => {
  const question = 'Which account has a budget for support?';
  const requests = mockAdaptiveModerator([
    checkpoint('continue', question, ['munger', 'taleb']),
    checkpoint('chair', 'How many teams have used it?'),
  ]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Earn sustainable open-source income', 1); });
  expect(requests).toHaveLength(6);
  const saved = store.getConversation(id)!.messages.slice(-1)[0]!;
  expect(saved.roundSelection).toEqual({
    status: 'continue', phase: 'opening', speakers: ['munger', 'taleb'], question, reason: 'The answer changes the paid pilot.',
    grounding: { statementId: store.getConversation(id)!.messages[1].id, bearing },
  });
  await act(async () => { await result.current.addRounds(id, 4); });
  expect(requests).toHaveLength(9);
  expect(requests[6].slice(-1)[0]?.content).toContain(question);
  expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection).toMatchObject({
    status: 'chair', question: 'How many teams have used it?',
  });
  await act(async () => { await result.current.addRounds(id, 2); await result.current.callOn(id, 'taleb'); });
  expect(requests).toHaveLength(9);
});

it('keeps scope refinement small, but replaces the old objective and opens all seats for a genuinely new agenda', async () => {
  const requests = mockAdaptiveModerator([
    checkpoint('continue', 'Who might buy support?', ['munger', 'taleb']),
    checkpoint('done'),
    checkpoint('done'),
  ]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Monetize a translation tool', 1); });
  await act(async () => { await result.current.sendMessage(id, 'Compare exactly two pilot offers', 1); });
  expect(requests).toHaveLength(6);
  await act(async () => { await result.current.startFromFocus(id, 3, 'refine'); });
  expect(requests).toHaveLength(9);
  const narrowed = requests[6].map(m => m.content).join('\n');
  expect(narrowed).toContain('Monetize a translation tool');
  expect(narrowed).toContain('Compare exactly two pilot offers');
  await act(async () => { await result.current.sendMessage(id, 'Explain why tides happen', 1); });
  await act(async () => { await result.current.startFromFocus(id, 1, 'replace'); });
  expect(requests).toHaveLength(15);
  const newAgenda = requests[9].map(m => m.content).join('\n');
  expect(newAgenda).toContain('Explain why tides happen');
  expect(newAgenda).not.toContain('Monetize a translation tool');
  expect(newAgenda).not.toContain('Compare exactly two pilot offers');
  expect(store.getConversation(id)!.messages.some(m => m.content === 'Monetize a translation tool')).toBe(true);
});

it('hears every hand-picked guest once, then calls only the guest needed for the saved question', async () => {
  const question = 'Which experiment should the team run?';
  const requests = mockAdaptiveModerator([checkpoint('continue', question, ['feynman']), checkpoint('done')]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Compare experimental designs', 1); });
  await act(async () => { await result.current.addRounds(id, 3); });
  expect(requests).toHaveLength(8);
  expect(new Set(store.getConversation(id)!.messages.slice(1, 6).map(m => m.characterId))).toEqual(new Set(adaptiveRoster));
  expect(store.getConversation(id)!.messages.slice(7).map(m => m.characterId)).toEqual(['feynman', '__moderator__']);
  expect(requests[6].slice(-1)[0]?.content).toContain(question);
  expect(requests[7][0].content).toContain('The chair chose these guests');
  expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection?.status).toBe('done');
});

it('repairs a missing opening plan once and stops after the exchange if no usable next question is returned', async () => {
  const requests = mockAdaptiveModerator([]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Stay on the original question', 3); });
  expect(requests).toHaveLength(9); // Five guests and host, then two guests and host.
  expect(requests[6][0].content).toContain('This is the first exchange');
  expect(requests[7][0].content).toContain('engage the lead’s specific reasoning');
});


it('keeps the host’s question when the chair adds a missing fact instead of starting a new agenda', async () => {
  const question = 'Which project has users you can reach this week?';
  const requests = mockAdaptiveModerator([checkpoint('chair', question), checkpoint('done')]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Find my first open-source revenue', 3); });
  expect(requests).toHaveLength(6);
  await act(async () => { await result.current.sendMessage(id, 'I can talk to two Subtitle Translator users.', 3, true); });
  expect(requests).toHaveLength(9);
  const captured = requests[6].filter(m => m.role === 'user').map(m => m.content).join('\n');
  expect(captured).toContain('Find my first open-source revenue');
  expect(captured).toContain('I can talk to two Subtitle Translator users.');
  expect(captured).toContain(question);
  expect(requests[8][0].content).toContain('do not ask for it again');
});


it('shares the same outcome contract for both ways of choosing a roster', async () => {
  const done = checkpoint('done');
  const requests = mockAdaptiveModerator([done, done]);
  const store = useConversationStore.getState();
  const roster = ['socrates', 'munger'];
  const auto = store.createConversation('roundtable', roster, undefined, undefined, 'adaptive');
  const fixed = store.createConversation('roundtable', roster);
  const { result } = renderHook(() => useRoundtable(auto));
  const topic = 'How do I earn my first revenue from open source?';
  await act(async () => { await result.current.sendMessage(auto, topic, 1); });
  await act(async () => { await result.current.sendMessage(fixed, topic, 1); });
  expect(requests).toHaveLength(6);
  expect(requests[0][0].content).toBe(requests[3][0].content);
  for (const req of [requests[2], requests[5]]) {
    expect(req[0].content).toContain('Let the chair’s question determine the result');
    expect(req[0].content).toContain('For a decision');
    expect(req[0].content).toContain('For a comparison');
  }
  expect(requests[2][0].content).toContain('opening guests were matched');
  expect(requests[5][0].content).toContain('The chair chose these guests');
  expect([requests[2], requests[5]].every(req => req[1].content.includes(topic))).toBe(true);
});


it('keeps the old transcript and gives a replacement an eligible automatic turn even when the last plan did not name that seat', async () => {
  const q = 'What evidence would change the recommendation?';
  const requests = mockAdaptiveModerator([checkpoint('continue', q, ['munger', 'taleb']), checkpoint('done')]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', adaptiveRoster, undefined, undefined, 'adaptive');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => { await result.current.sendMessage(id, 'Improve the moderation plan', 1); });
  const priorTranscript = store.getConversation(id)!.messages.map(m => m.id);
  store.replacePanelist(id, 'socrates', 'adam-smith');
  expect(store.getConversation(id)!.characters[0]).toBe('adam-smith');
  expect(store.getConversation(id)!.pendingPanelists).toEqual(['adam-smith']);
  await act(async () => { await result.current.addRounds(id, 1); });
  const after = store.getConversation(id)!;
  expect(after.messages.slice(0, priorTranscript.length).map(m => m.id)).toEqual(priorTranscript);
  expect(after.messages.slice(priorTranscript.length).map(m => m.characterId)).toEqual(['adam-smith', 'munger', '__moderator__']);
  expect(requests[6].slice(-1)[0]?.content).toContain(q);
  expect(after.pendingPanelists).toEqual([]);
});

it('rejects duplicate/orphan replacements and limits invite paths to ten unique seats', () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'taleb']);
  store.replacePanelist(id, 'socrates', 'taleb');
  store.replacePanelist(id, 'unknown', 'munger');
  expect(store.getConversation(id)!.characters).toEqual(['socrates', 'taleb']);
  store.updateCharacters(id, ['socrates', 'taleb', 'taleb', ...Array.from({ length: 12 }, (_, i) => 'guest-' + i)]);
  const seats = store.getConversation(id)!.characters;
  expect(seats).toHaveLength(10);
  expect(new Set(seats).size).toBe(10);
});

it('reopens an answered self-selected agenda only for the guest the chair asks, carrying earlier confirmed facts', async () => {
  const requests = mockAdaptiveModerator(Array.from({ length: 4 }, () => checkpoint('done')));
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman']);
  const { result } = renderHook(() => useRoundtable(id));

  await act(async () => { await result.current.sendMessage(id, 'Decide whether to start a paid pilot', 2); });
  await act(async () => { await result.current.callOn(id, 'feynman'); });
  expect(requests).toHaveLength(7);
  await act(async () => { await result.current.sendMessage(id, 'No teams can participate', 1); });
  const focus = store.getConversation(id)!.messages.slice(-1)[0]!;
  store.updateMessageContent(id, focus.id, 'Exactly one team can join');
  await act(async () => { await result.current.startFromFocus(id, 1, 'refine'); });
  await act(async () => { await result.current.callOn(id, 'feynman', 'What would falsify the pilot result?'); });

  const convo = store.getConversation(id)!;
  expect(convo.messages.slice(-2).map(m => m.characterId)).toEqual(['feynman', '__moderator__']);
  expect(convo.messages.slice(-2)[0]?.roundSelection).toEqual({
    speakers: ['feynman'], question: 'What would falsify the pilot result?', singleRound: true,
  });
  for (const req of requests.slice(-2)) {
    const input = req.slice(1).map(m => m.content).join(' ');
    expect(input).toContain('Decide whether to start a paid pilot');
    expect(input).toContain('Exactly one team can join');
    expect(input).toContain('What would falsify the pilot result?');
    expect(input).not.toContain('No teams can participate');
  }
});

describe('independent opening and a single useful follow-up', () => {
  function mockSpeeches(plans: string[]) {
    const requests: ChatParams['messages'][] = [];
    let summaries = 0;
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
      async *chat({ messages }) {
        requests.push(messages);
        const moderator = messages[0].content.includes(MODERATOR_SYSTEM_PROMPT);
        yield moderator ? 'Visible synthesis ' + summaries : 'Independent take ' + requests.length;
        if (moderator) yield '<!--LT_ROUND_PLAN ' + plans[summaries++] + '-->';
      },
    });
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
    return requests;
  }

  it.each([undefined, 'adaptive'] as const)('isolates the opening under roster mode %s, then reveals it for a useful challenge', async mode => {
    const q = 'Would the buyer accept a manual report?';
    const requests = mockSpeeches([checkpoint('continue', q, ['feynman']), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman'], undefined, undefined, mode);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Decide whether to build an audit export', 3));

    expect(requests).toHaveLength(6);
    for (const req of requests.slice(0, 3)) {
      expect(req[0].content).toContain('independent opening judgment');
      expect(req[1].content).toContain('Decide whether to build an audit export');
      expect(req.slice(1).map(m => m.content).join(' ')).not.toContain('Independent take');
    }
    for (const req of requests.slice(3, 5)) {
      const context = req.slice(1).map(m => m.content).join(' ');
      for (let i = 1; i <= 3; i++) expect(context).toContain('Independent take ' + i);
    }
    expect(requests[4].slice(-1)[0]?.content).toContain(q);
    expect(store.getConversation(id)!.messages[3].roundSelection?.phase).toBe('opening');
    expect(store.getConversation(id)!.messages[5].roundSelection?.phase).toBeUndefined();
  });

  it.each([undefined, 'adaptive'] as const)('asks for a decisive missing fact rather than claiming an opening decision is settled (%s)', async mode => {
    const question = 'How many months of cash runway remain at the current burn rate?';
    const requests = mockSpeeches([checkpoint('chair', question), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman'], undefined, undefined, mode);
    const { result } = renderHook(() => useRoundtable(id));

    await act(async () => result.current.sendMessage(id, 'Should my startup pursue growth or profitability now?', 3));
    expect(requests).toHaveLength(3); // Wait for the chair rather than spending the remaining automatic rounds.
    expect(requests[2][0].content).toContain('independent opening views, not a tested consensus');
    expect(requests[2][0].content).toContain('A conditional result can finish a general comparison, but it does not settle a concrete decision');
    expect(requests[2][0].content).toContain('Give any useful conditional answer first, then ask for exactly one decisive input');
    expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection).toMatchObject({ status: 'chair', question });

    await act(async () => result.current.sendMessage(id, 'We have four months of runway.', 3, true));
    const subsequentModerator = requests.slice(-1)[0]!;
    expect(subsequentModerator[0].content).not.toContain('independent opening views, not a tested consensus');
    expect(subsequentModerator.slice(1).map(m => m.content).join(' ')).toContain('We have four months of runway.');
    expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection?.status).toBe('done');
  });

  it.each([undefined, 'adaptive'] as const)('overrides an opening done and requires replies across guests before closing (%s)', async mode => {
    const requests = mockSpeeches([checkpoint('done'), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman'], undefined, undefined, mode);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Is human nature good or evil?'));
    expect(requests).toHaveLength(6);
    const messages = store.getConversation(id)!.messages;
    expect(messages[3].roundSelection).toMatchObject({ status: 'continue', phase: 'opening', speakers: ['munger', 'feynman'] });
    expect(requests[3][0].content).toContain('named guest’s actual claim');
    expect(requests[3].slice(1).map(m => m.content).join(' ')).toContain(messages[2].content);
    expect(requests[4].slice(1).map(m => m.content).join(' ')).toContain(messages[4].content);
    expect(messages.slice(-1)[0]?.roundSelection?.status).toBe('done');
  });

  it.each([
    { target: 99, bearing: 'It affects how we decide whether the trait is innate.' },
    { target: 1, bearing: '' },
  ])('does not schedule a later side question without a real source and an impact on the original topic (%j)', async anchor => {
    const original = 'Is kindness innate or learned?';
    const requests = mockSpeeches([
      checkpoint('continue', 'Which outcome distinguishes the accounts when nobody is watching?', ['munger']),
      JSON.stringify({ status: 'continue', question: 'How much punishment is fair?', speakers: ['feynman'], ...anchor }),
    ]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, original));

    expect(requests).toHaveLength(5);
    expect(requests[4][0].content).toContain('Do not let the current test become a substitute objective');
    const hostContext = requests[4].slice(1).map(m => m.content).join(' ');
    expect(hostContext).toContain(original);
    expect(hostContext).toContain('"originalQuestion":"the preceding request from the chair"');
    expect(hostContext).toContain('[Statement 1]');
    expect(hostContext).not.toContain('[Statement 2]');
    expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection).toMatchObject({ status: 'pause', question: '' });
    await act(async () => { await result.current.addRounds(id, 1); });
    expect(requests).toHaveLength(5);
  });

  it('carries the checked source and distinct bearing through persistence into both guest and host requests', async () => {
    const topic = 'Is kindness innate or learned?';
    const link = 'Behavior without penalties may distinguish a learned rule from an early preference.';
    const requests = mockSpeeches([
      JSON.stringify({ status: 'continue', question: 'What happens when the penalty is removed?',
        speakers: ['munger'], target: 2, bearing: link, reason: 'A short summary reason.' }),
      checkpoint('done'),
    ]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => { await result.current.sendMessage(id, topic, 1); });
    const saved = JSON.parse(JSON.stringify(store.getConversation(id)!));
    const source = saved.messages[2];
    expect(saved.messages[3].roundSelection.grounding).toEqual({ statementId: source.id, bearing: link });

    const imported = { ...saved, id: 'roundtable-resumed' };
    expect(store.importConversations([imported])).toBe(1);
    await act(async () => { await result.current.addRounds(imported.id, 1); });
    expect(requests).toHaveLength(5);
    const guest = requests[3].map(m => m.content).join('\n');
    const host = requests[4].map(m => m.content).join('\n');
    expect(guest).toContain('[Statement under test]: ' + source.content);
    expect(guest).toContain(link);
    expect(host).toContain('[Statement under test — ');
    expect(host).toContain(source.content);
    expect(host).toContain(link);
  });

  it('replaces an opening plan that merely repeats the chair’s original question', async () => {
    const topic = 'Is human nature good or evil?';
    const requests = mockSpeeches([checkpoint('continue', topic, ['munger']), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, topic));
    expect(requests).toHaveLength(6);
    const first = store.getConversation(id)!.messages[3].roundSelection;
    expect(first?.question).toContain('opening claim');
    expect(first?.question).not.toBe(topic);
  });

  it('resumes an earlier client’s premature opening conclusion in place', async () => {
    const requests = mockSpeeches([checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman']);
    store.addMessage(id, 'user', 'Is human nature good or evil?', undefined);
    const selection = { phase: 'opening' as const, speakers: ['munger', 'feynman'], question: '' };
    store.addMessage(id, 'character', 'Habit can build a durable inclination.', 'munger', undefined, selection);
    store.addMessage(id, 'character', 'The same person can act differently under pressure.', 'feynman', undefined, selection);
    store.addMessage(id, 'character', 'Opening summary only.', '__moderator__', undefined,
      { ...selection, phase: undefined, status: 'done' });
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => { await result.current.addRounds(id, 1); });
    expect(requests).toHaveLength(3);
    expect(requests[0].slice(1).map(m => m.content).join(' ')).toContain('under pressure');
    expect(store.getConversation(id)!.messages[4].roundSelection?.singleRound).toBe(true);
    expect(store.getConversation(id)!.messages.filter(m => m.role === 'user')).toHaveLength(1);
  });

  it.each([undefined, 'adaptive'] as const)('stops automatically at ten completed rounds without closing the next question (%s)', async mode => {
    const questions = Array.from({ length: 10 }, (_, i) => 'What would invalidation test number ' + (i + 1) + ' show?');
    const requests = mockSpeeches([...questions.map(question => checkpoint('continue', question, ['munger'])), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman'], undefined, undefined, mode);
    const { result } = renderHook(() => useRoundtable(id));

    await act(async () => result.current.sendMessage(id, 'Test our draft decision rule.'));
    let summaries = store.getConversation(id)!.messages.filter(m => m.characterId === '__moderator__');
    expect(summaries).toHaveLength(10);
    expect(requests).toHaveLength(21);
    expect(requests[2][0].content).toContain('If an available counterexample could break a proposed definition');
    expect(requests[20][0].content).toContain('last scheduled round of this batch');
    expect(summaries[9].roundSelection).toMatchObject({ status: 'continue', question: questions[9] });

    await act(async () => { await result.current.addRounds(id, 1); });
    summaries = store.getConversation(id)!.messages.filter(m => m.characterId === '__moderator__');
    expect(requests).toHaveLength(23);
    expect(summaries[10].roundSelection?.status).toBe('done');
  });

  it('preserves a material follow-up instead of finishing at an explicit one-round internal cap', async () => {
    const question = 'At what runway would a paid acquisition experiment become too risky?';
    const requests = mockSpeeches([checkpoint('continue', question, ['munger']), checkpoint('done')]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'When should startups choose growth over profitability?', 1));
    expect(requests).toHaveLength(3);
    expect(requests[2][0].content).toContain('last scheduled round of this batch, not necessarily the end of the meeting');
    expect(store.getConversation(id)!.messages.slice(-1)[0]?.roundSelection).toMatchObject({ status: 'continue', question });

    await act(async () => { await result.current.addRounds(id, 1); });
    expect(requests).toHaveLength(5);
    expect(store.getConversation(id)!.messages.slice(-2).map(m => m.characterId)).toEqual(['munger', '__moderator__']);
    expect(requests[3].slice(-1)[0]?.content).toContain(question);
  });

  it('stops before another automatic turn on the same question and keeps it available to the chair', async () => {
    const q = 'Who can approve this pilot?';
    const requests = mockSpeeches([checkpoint('continue', q, ['munger']),
      checkpoint('continue', '  WHO can approve this pilot？ ', ['feynman'])]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Find a path to paid pilots', 10));
    expect(requests).toHaveLength(6);
    expect(store.getConversation(id)!.messages.slice(-1)[0].roundSelection?.status).toBe('continue');
  });

  it('pauses for the chair, then stays on their answer and pursues a material follow-up', async () => {
    const requests = mockSpeeches([
      JSON.stringify({ status: 'chair', question: 'Who can pay?', bearing }),
      checkpoint('continue', 'Will a manual report suffice?', ['feynman']),
      checkpoint('done'),
    ]);
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Find a path to paid pilots', 10));
    expect(requests).toHaveLength(4);
    await act(async () => result.current.sendMessage(id, 'One enterprise buyer can pay', undefined, true));
    expect(requests).toHaveLength(9);
    expect(requests[7].slice(-1)[0]?.content).toContain('Will a manual report suffice?');
    const context = requests[4].slice(1).map(m => m.content).join(' ');
    expect(context).toContain('Who can pay?');
    expect(context).toContain('One enterprise buyer can pay');
  });
});

it.each([undefined, 'adaptive'] as const)('routes explicit tasks to the intended guest and host in mode %s', async mode => {
  const task = 'Find a falsifiable test for hidden neighbouring column text';
  const second = 'Check the recurring support cost';
  const requests = mockAdaptiveModerator([
    checkpoint('continue', 'What is worth measuring first?', ['feynman']),
    checkpoint('done'), checkpoint('done'),
  ]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman'], undefined, undefined, mode);
  store.setPanelTasks(id, [{ id: 'feynman', task }, { id: 'munger', task: second }]);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.sendMessage(id, 'Improve offline PDF reading', 2));

  expect(requests).toHaveLength(6);
  const opening = store.getConversation(id)!.messages.slice(1, 4);
  for (const [index, speech] of opening.entries()) {
    const prompt = requests[index].map(m => m.content).join('\n');
    expect(prompt.includes(task)).toBe(speech.characterId === 'feynman');
    expect(prompt.includes(second)).toBe(speech.characterId === 'munger');
  }
  expect(requests[3][0].content).toContain(task);
  expect(requests[3][0].content).toContain(second);
  expect(requests[4].map(m => m.content).join('\n')).toContain(task);
  expect(requests[4].map(m => m.content).join('\n')).not.toContain(second);

  await act(async () => result.current.sendMessage(id, 'Why does everyone see a rainbow from a different position?', 1));
  await act(async () => result.current.startFromFocus(id, 1, 'replace'));
  expect(requests.slice(-4).flat().map(m => m.content).join('\n')).not.toContain(task);
  expect(requests.slice(-4).flat().map(m => m.content).join('\n')).not.toContain(second);
});
it('keeps an unconfirmed chair draft idle even across a summary', async () => {
  const requests = mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.sendMessage(id, 'Topic', 1));
  await act(async () => result.current.sendMessage(id, 'Draft'));
  store.addMessage(id, 'character', 'Summary', '__summarize__');
  await act(async () => result.current.addRounds(id, 1));
  expect(requests).toHaveLength(3);
  await act(async () => result.current.startFromFocus(id, 1));
  expect(requests).toHaveLength(6);
});

it('replans a failed nomination after its only speaker leaves, without spending another round', async () => {
  const requests = mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.sendMessage(id, 'Topic', 1));
  useSettingsStore.getState().setApiKey('deepseek', '');
  await act(async () => result.current.callOn(id, 'munger'));
  expect(result.current.canRetry).toBe(true);
  store.updateCharacters(id, ['socrates', 'taleb']);
  useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
  await act(async () => result.current.retryFailed());
  const next = store.getConversation(id)!.messages.slice(4);
  expect(next.map(m => m.characterId)).toEqual(['taleb', 'socrates', '__moderator__']);
  expect(next[0].roundSelection?.singleRound).toBe(true);
  expect(requests).toHaveLength(6);
});

it.each([1, 3])('stops at empty stream %i and retries the same bubble before advancing', async empty => {
  const requests = mockAdapter();
  const adapter = registry.getAdapter('deepseek')!;
  const chat = adapter.chat;
  let calls = 0;
  adapter.chat = async function* (params) {
    if (++calls === empty) {
      if (empty === 3) yield '<!--LT_ROUND_PLAN ' + propose(['munger']) + '-->';
      return;
    }
    yield* chat(params);
  };
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.sendMessage(id, 'Topic', 2));
  expect(calls).toBe(empty);
  const stopped = store.getConversation(id)!.messages[empty];
  expect(stopped.content).toBe('');
  await act(async () => result.current.addRounds(id, 1));
  expect(store.getConversation(id)!.messages[empty]).toMatchObject({ id: stopped.id, content: expect.stringContaining('Response') });
  expect(requests).toHaveLength(3);
});

it('distinguishes an interrupted new host on legacy speeches from a saved legacy conclusion', async () => {
  const requests = mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'Legacy evidence', 'socrates');
  const host = store.addMessage(id, 'character', 'Legacy conclusion', '__moderator__');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.addRounds(id, 1));
  expect(requests).toHaveLength(3);
  store.removeMessagesFrom(id, host);
  const adapter = registry.getAdapter('deepseek')!;
  const chat = adapter.chat;
  adapter.chat = async function* () { yield 'Incomplete conclusion'; throw new Error('offline'); };
  await act(async () => result.current.retryModerator(id));
  const saved = JSON.parse(localStorage.getItem('legend-talk-conversations')!).state.conversations[0];
  const copy = id + '-restored';
  expect(store.importConversations([{ ...saved, id: copy }])).toBe(1);
  adapter.chat = chat;
  await act(async () => result.current.addRounds(copy, 1));
  expect(requests).toHaveLength(4);
  expect(requests[3].map(m => m.content).join(' ')).not.toContain('Incomplete conclusion');
  const restored = store.getConversation(copy)!.messages;
  expect(restored).toHaveLength(3);
  expect(restored[2]).toMatchObject({ id: saved.messages[2].id, content: 'Response 4' });
  expect(restored[2].roundSelection).toBeDefined();
});

it('discards the previous error when rewinding to a chair draft', async () => {
  mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.sendMessage(id, 'Topic', 1));
  await act(async () => result.current.sendMessage(id, 'Draft'));
  const directive = store.getConversation(id)!.messages[4];
  useSettingsStore.getState().setApiKey('deepseek', '');
  await act(async () => result.current.startFromFocus(id, 1));
  expect(result.current.error).toBeTruthy();
  act(() => result.current.retryFromIntervention(id, directive.id));
  expect(result.current.error).toBeNull();
  expect(result.current.canRetry).toBe(false);
});

describe('pre-checkpoint conversation compatibility', () => {
  it.each(['refine', 'replace'] as const)('retains edited legacy scope across %s, import and rewind', async mode => {
    const requests = mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    const scope = 'Edited scope: only remote workers';
    store.addMessage(id, 'user', 'Original question', undefined);
    store.addMessage(id, 'user', 'Original intervention', undefined, 'Original question');
    store.addMessage(id, 'character', scope, '__focus__');
    const speech = store.addMessage(id, 'character', 'Old answer', 'socrates');
    store.addMessage(id, 'character', 'Old synthesis', '__moderator__');
    store.addMessage(id, 'character', 'Summary', '__summarize__');
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.sendMessage(id, 'Cost limit'));
    const saved = JSON.parse(localStorage.getItem('legend-talk-conversations')!).state.conversations[0];
    expect(JSON.stringify(saved)).toContain(scope);
    const copy = id + '-copy';
    expect(store.importConversations([{ ...saved, id: copy }])).toBe(1);
    await act(async () => result.current.startFromFocus(copy, 1, mode));
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      const body = request.map(m => m.content).join(' ');
      expect(body).toContain('Cost limit');
      expect(body.split(scope).length - 1).toBe(mode === 'refine' ? 1 : 0);
    }
    store.removeMessagesFrom(copy, speech);
    await act(async () => result.current.continueFrom(copy, 'socrates', 1));
    expect(requests).toHaveLength(6);
    for (const request of requests.slice(3)) {
      const body = request.map(m => m.content).join(' ');
      expect(body).toContain(scope);
      expect(body).not.toContain('Cost limit');
    }
  });

  it.each([0, 1, 2, 3])('replays an imported four-seat second round from position %i', async index => {
    const requests = mockAdaptiveModerator([JSON.stringify({ status: 'done', question: '', speakers: [] })]);
    const store = useConversationStore.getState();
    const seats = ['plato', 'socrates', 'munger', 'taleb'];
    const id = store.createConversation('roundtable', seats);
    store.addMessage(id, 'user', 'Topic', undefined);
    for (const round of [1, 2]) {
      for (const speaker of seats) store.addMessage(id, 'character', round + speaker, speaker);
      store.addMessage(id, 'character', 'Conclusion ' + round, '__moderator__');
    }
    const copy = id + '-copy';
    expect(store.importConversations([{ ...store.getConversation(id), id: copy }])).toBe(1);
    const { result } = renderHook(() => useRoundtable(copy));
    const before = store.getConversation(copy)!.messages;
    const target = before[6 + index];
    store.removeMessagesFrom(copy, target.id);
    await act(async () => result.current.continueFrom(copy, target.characterId!, undefined, target.roundSelection));
    const after = store.getConversation(copy)!.messages;
    expect(after.slice(0, 6 + index)).toEqual(before.slice(0, 6 + index));
    expect(after.slice(6).map(m => m.characterId)).toEqual([...seats, '__moderator__']);
    expect(requests).toHaveLength(5 - index);
  });
});

it.each(['branch', 'rewind'] as const)('recovers an older confirmed focus from the next legacy snapshot on %s', async action => {
  const requests = mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const edited = 'Only count the October pilot';
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'user', 'Narrow the pilot', undefined, 'Topic');
  const first = store.addMessage(id, 'character', 'First answer', 'socrates');
  const second = store.addMessage(id, 'character', 'Second answer', 'munger');
  store.addMessage(id, 'character', 'Old conclusion', '__moderator__');
  store.addMessage(id, 'user', 'New instruction', undefined, edited);
  store.addMessage(id, 'character', 'New scope', '__focus__');
  const active = action === 'branch' ? store.branchConversation(id, first) : id;
  if (action === 'rewind') store.removeMessagesFrom(id, second);
  const { result } = renderHook(() => useRoundtable(active));
  await act(async () => result.current.addRounds(active, 1));
  expect(requests).toHaveLength(2);
  for (const request of requests) {
    const text = request.map(m => m.content).join(' ');
    expect(text).toContain(edited);
    expect(text).not.toMatch(/New instruction|New scope/);
  }
  if (action === 'branch') expect(store.getConversation(id)!.messages[1].focusMode).toBeUndefined();
});

it.each(['live', 'archived', 'draft', 'archived draft'] as const)('branches at the chair with a %s focus, then reloads before sending', async kind => {
  const requests = mockAdapter();
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const scope = 'Restrict this to the October pilot';
  store.addMessage(id, 'user', 'Topic', undefined);
  const chair = store.addMessage(id, 'user', 'Narrow the pilot', undefined, 'Topic');
  if (!kind.startsWith('archived')) store.addMessage(id, 'character', scope, '__focus__');
  store.addMessage(id, 'character', 'Separate summary', '__summarize__');
  if (!kind.endsWith('draft')) {
    store.addMessage(id, 'character', 'Later claim', 'socrates');
    store.addMessage(id, 'character', 'Later synthesis', '__moderator__');
  }
  if (kind.startsWith('archived')) store.addMessage(id, 'user', 'Later instruction', undefined, scope);
  const source = JSON.stringify(store.getConversation(id));
  const branch = store.branchConversation(id, chair);
  const saved = JSON.parse(JSON.stringify(store.getConversation(branch)));
  const copy = branch + '-copy';
  expect(store.importConversations([{ ...saved, id: copy }])).toBe(1);
  const { result } = renderHook(() => useRoundtable(copy));
  await act(async () => result.current.addRounds(copy, 1));
  if (kind.endsWith('draft')) {
    expect(requests).toHaveLength(0);
    expect(saved.messages[2]).toMatchObject({ characterId: '__focus__', content: scope });
    await act(async () => result.current.startFromFocus(copy, 1));
  }
  expect(requests).toHaveLength(3);
  for (const request of requests) {
    const text = request.map(m => m.content).join(' ');
    expect(text).toContain(scope);
    expect(text).not.toMatch(/Later|Separate summary/);
  }
  expect(JSON.stringify(store.getConversation(id))).toBe(source);
});

it.each(['stale order', 'departed guest'])('grounds the host in completed turns after a replay with %s', async scenario => {
  const requests = mockAdaptiveModerator([propose(['socrates'])]);
  const store = useConversationStore.getState();
  const seats = ['plato', 'socrates', 'munger', 'taleb'];
  const id = store.createConversation('roundtable', seats);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'Legacy claim', 'socrates');
  store.addMessage(id, 'character', 'Conclusion', '__moderator__');
  const interrupted = store.addMessage(id, 'character', 'Abandoned fragment', 'taleb', undefined,
    { speakers: seats, question: 'Next?' });
  store.addMessage(id, 'character', 'Summary', '__summarize__');
  const departed = scenario === 'departed guest';
  if (departed) store.replacePanelist(id, 'taleb', 'feynman');
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.addRounds(id, 1));
  const expected = departed ? seats.slice(0, 3) : ['taleb', ...seats.slice(0, 3)];
  const messages = store.getConversation(id)!.messages;
  const finished = messages.filter(m => m.roundSpeechComplete);
  expect(finished.map(m => m.characterId)).toEqual(expected);
  expect(finished[0].id === interrupted).toBe(!departed);
  expect(requests).toHaveLength(expected.length + 1);
  expect(requests.flat().map(m => m.content).join(' ')).not.toContain('Abandoned fragment');
  expect(messages[messages.length - 1].roundSelection?.grounding?.statementId).toBe(finished[0].id);
});

it('retains unmarked guest evidence when retrying a settled early routed host after the cut', async () => {
  const requests = mockAdaptiveModerator([propose(['socrates'])]);
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  store.addMessage(id, 'user', 'Topic', undefined);
  const selection = { speakers: ['socrates', 'munger'], question: 'Which pilot?' };
  const claim = store.addMessage(id, 'character', 'Early evidence', 'socrates', undefined, selection);
  store.addMessage(id, 'character', 'Second claim', 'munger', undefined, selection);
  const host = store.addMessage(id, 'character', 'Conclusion', '__moderator__', undefined, selection);
  store.removeMessagesFrom(id, host);
  const { result } = renderHook(() => useRoundtable(id));
  await act(async () => result.current.retryModerator(id));
  expect(requests).toHaveLength(1);
  expect(requests[0].map(m => m.content).join(' ')).toContain('[Statement 1] Early evidence');
  expect(store.getConversation(id)!.messages[3].roundSelection?.grounding?.statementId).toBe(claim);
});
