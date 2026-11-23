import { renderHook, act, waitFor } from '@testing-library/react';
import { useChat } from '../../src/hooks/useChat';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';

beforeEach(() => {
  useConversationStore.setState(useConversationStore.getInitialState());
  useSettingsStore.setState(useSettingsStore.getInitialState());
  localStorage.clear();
});

describe('useChat', () => {
  it('keeps the original task controllable after remount and rejects a duplicate send', async () => {
    const chat = vi.fn(async function* ({ signal }: import('../../src/types').ChatParams) {
      yield 'Partial';
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }));
    });
    vi.spyOn(registry, 'getAdapter').mockReturnValue({ id: 'deepseek', name: 'Test', models: [], chat });
    useSettingsStore.getState().setApiKey('deepseek', 'test-key');
    const store = useConversationStore.getState();
    const id = store.createConversation('single', ['socrates']);
    const original = renderHook(() => useChat(id));
    let task!: Promise<void>;
    act(() => { task = original.result.current.sendMessage(id, 'Topic'); });
    await waitFor(() => expect(store.getConversation(id)?.messages[1].content).toBe('Partial'));
    original.unmount();

    const reopened = renderHook(() => useChat(id));
    expect(reopened.result.current.isGenerating).toBe(true);
    await act(async () => reopened.result.current.sendMessage(id, 'Duplicate'));
    expect(chat).toHaveBeenCalledTimes(1);
    await act(async () => { reopened.result.current.stop(); await task; });
    expect(reopened.result.current.isGenerating).toBe(false);
    expect(store.getConversation(id)?.messages.map(m => m.content)).toEqual(['Topic', 'Partial']);
  });
  it('sends a message and streams response', async () => {
    const mockChat = async function* () {
      yield 'Hello';
      yield ' there';
    };
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'openai',
      name: 'OpenAI',
      models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
      chat: mockChat,
    });

    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');

    const convId = useConversationStore.getState().createConversation('single', ['socrates']);
    const { result } = renderHook(() => useChat(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'What is truth?');
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0].role).toBe('user');
    expect(conv.messages[0].content).toBe('What is truth?');
    expect(conv.messages[1].role).toBe('character');
    expect(conv.messages[1].content).toBe('Hello there');
    expect(conv.messages[1].characterId).toBe('socrates');
  });

  it('regenerate appends a new character message without adding a user message', async () => {
    const mockChat = async function* () {
      yield 'Regenerated answer';
    };
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'openai',
      name: 'OpenAI',
      models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
      chat: mockChat,
    });

    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');

    const convId = useConversationStore.getState().createConversation('single', ['socrates']);

    // Pre-populate a user message and a character message
    useConversationStore.getState().addMessage(convId, 'user', 'What is virtue?', undefined);
    useConversationStore.getState().addMessage(convId, 'character', 'Original answer', 'socrates');

    const { result } = renderHook(() => useChat(convId));

    await act(async () => {
      await result.current.regenerate(convId);
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // Should have 3 messages: original user, original character, regenerated character
    expect(conv.messages).toHaveLength(3);
    expect(conv.messages[0].role).toBe('user');
    expect(conv.messages[1].role).toBe('character');
    expect(conv.messages[1].content).toBe('Original answer');
    expect(conv.messages[2].role).toBe('character');
    expect(conv.messages[2].content).toBe('Regenerated answer');
    expect(conv.messages[2].characterId).toBe('socrates');
  });

  it('persists the user message and surfaces an error when no API key is configured', async () => {
    // No API key set — resolveProvider() returns null
    const convId = useConversationStore.getState().createConversation('single', ['socrates']);
    const { result } = renderHook(() => useChat(convId));

    await act(async () => {
      await result.current.sendMessage(convId, 'What is truth?');
    });

    const conv = useConversationStore.getState().getConversation(convId)!;
    // The typed message must not be swallowed — Retry removes it and re-sends,
    // relying on the re-add to not destroy content.
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].content).toBe('What is truth?');
    expect(result.current.error).toBeTruthy();
  });
});
