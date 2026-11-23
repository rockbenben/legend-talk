import { renderHook, act } from '@testing-library/react';
import { useRoundtable } from '../../src/hooks/useRoundtable';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';
import type { ChatParams } from '../../src/types';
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
    yield `Response ${requests.length}`;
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

describe('useRoundtable', () => {
  it('uses moderation boundaries when the roster grew after a completed round', async () => {
    mockAdapter();
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'munger']);
    store.addMessage(id, 'user', 'Topic', undefined);
    store.addMessage(id, 'character', 'Previous speech', 'socrates');
    store.addMessage(id, 'character', 'Previous response', 'munger');
    store.addMessage(id, 'character', 'Previous synthesis', '__moderator__');
    store.updateCharacters(id, ['socrates', 'munger', 'feynman']);
    const { result } = renderHook(() => useRoundtable(id));
    await act(async () => result.current.continueFrom(id, 'socrates', 2));
    expect(store.getConversation(id)?.messages.slice(4).map(m => m.characterId))
      .toEqual(['socrates', 'munger', 'feynman', '__moderator__']);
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
    // 1 user + (2 chars + 1 moderator) * 2 rounds = 7 messages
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

  it('defaults to 3 rounds', async () => {
    mockAdapter();

    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'munger']);
    const { result } = renderHook(() => useRoundtable(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'Topic');
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // 1 user + (2 chars + 1 moderator) * 3 rounds = 10 messages
    expect(conv.messages).toHaveLength(10);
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
