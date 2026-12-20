import { flushConversationStorage, useConversationStore } from '../../src/stores/conversations';

beforeEach(() => {
  useConversationStore.setState(useConversationStore.getInitialState());
  localStorage.clear();
});

it('validates nested messages and deduplicates IDs within a backup', () => {
  const store = useConversationStore.getState();
  const source = store.createConversation('single', ['socrates']);
  store.addMessage(source, 'user', 'Topic', undefined);
  const valid = { ...store.getConversation(source)!, id: 'backup' };
  expect(store.importConversations([
    valid, valid, { ...valid, id: 'bad', messages: [{ id: 'x', role: 'user', content: 42 }] },
  ])).toBe(1);
  expect(store.getConversation('backup')?.messages[0].content).toBe('Topic');
  expect(store.getConversation('bad')).toBeUndefined();
});

it('coalesces streaming serialization and never writes a deferred deleted conversation', () => {
  const store = useConversationStore.getState();
  const archive = store.createConversation('single', ['socrates']);
  store.addMessage(archive, 'user', 'x'.repeat(800_000), undefined);
  const id = store.createConversation('single', ['socrates']);
  const msg = store.addMessage(id, 'character', '', 'socrates');
  const write = vi.spyOn(localStorage, 'setItem');
  try {
    for (let i = 1; i <= 5; i++) store.updateMessageContent(id, msg, 'y'.repeat(i), true);
    expect(store.getConversation(id)?.messages[0].content).toBe('yyyyy');
    expect(write).not.toHaveBeenCalled();
    flushConversationStorage();
    expect(write).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('legend-talk-conversations')).toContain('yyyyy');

    store.updateMessageContent(id, msg, 'pending', true);
    store.deleteConversation(id);
    flushConversationStorage();
    expect(write).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('legend-talk-conversations')).not.toContain(id);
  } finally {
    write.mockRestore();
  }
});

describe('conversationStore', () => {
  it('starts with empty conversations', () => {
    expect(useConversationStore.getState().conversations).toEqual([]);
  });

  it('auto-title truncation does not split a surrogate pair (no lone � at the cut)', () => {
    const id = useConversationStore.getState().createConversation('single', ['socrates']);
    const content = '问'.repeat(28) + '😀后续内容';
    useConversationStore.getState().addMessage(id, 'user', content, undefined);
    const title = useConversationStore.getState().getConversation(id)!.title!;
    expect([...title].length).toBe(29);
    expect(title.endsWith('😀')).toBe(true);
  });

  it('creates a single conversation', () => {
    const { createConversation } = useConversationStore.getState();
    const id = createConversation('single', ['socrates']);
    const conv = useConversationStore.getState().conversations[0];
    expect(conv.id).toBe(id);
    expect(conv.type).toBe('single');
    expect(conv.characters).toEqual(['socrates']);
    expect(conv.messages).toEqual([]);
  });

  it('creates a roundtable conversation', () => {
    const { createConversation } = useConversationStore.getState();
    const id = createConversation('roundtable', ['socrates', 'munger', 'feynman']);
    const conv = useConversationStore.getState().conversations[0];
    expect(conv.id).toBe(id);
    expect(conv.type).toBe('roundtable');
    expect(conv.characters).toEqual(['socrates', 'munger', 'feynman']);
  });

  it('adds a message to a conversation', () => {
    const { createConversation, addMessage } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    const msgId = addMessage(convId, 'user', 'Hello', undefined);
    const conv = useConversationStore.getState().conversations[0];
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].id).toBe(msgId);
    expect(conv.messages[0].role).toBe('user');
    expect(conv.messages[0].content).toBe('Hello');
  });

  it('adds a character message with characterId', () => {
    const { createConversation, addMessage } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    addMessage(convId, 'character', 'Let me ask you a question.', 'socrates');
    const msg = useConversationStore.getState().conversations[0].messages[0];
    expect(msg.characterId).toBe('socrates');
  });

  it('updates message content (for streaming)', () => {
    const { createConversation, addMessage, updateMessageContent } =
      useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    const msgId = addMessage(convId, 'character', '', 'socrates');
    updateMessageContent(convId, msgId, 'Hello');
    updateMessageContent(convId, msgId, 'Hello world');
    const msg = useConversationStore.getState().conversations[0].messages[0];
    expect(msg.content).toBe('Hello world');
  });

  it('deletes a conversation', () => {
    const { createConversation, deleteConversation } = useConversationStore.getState();
    const id = createConversation('single', ['socrates']);
    expect(useConversationStore.getState().conversations).toHaveLength(1);
    deleteConversation(id);
    expect(useConversationStore.getState().conversations).toHaveLength(0);
  });

  it('gets a conversation by id', () => {
    const { createConversation, getConversation } = useConversationStore.getState();
    const id = createConversation('single', ['socrates']);
    const conv = getConversation(id);
    expect(conv).toBeDefined();
    expect(conv!.id).toBe(id);
  });

  it('auto-sets title from first user message', () => {
    const { createConversation, addMessage } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    addMessage(convId, 'user', 'What is the meaning of life and how should I live it?', undefined);
    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.title).toBe('What is the meaning of life a');
  });

  it('does not overwrite existing title', () => {
    const { createConversation, addMessage, renameConversation } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    renameConversation(convId, 'My Topic');
    addMessage(convId, 'user', 'Hello', undefined);
    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.title).toBe('My Topic');
  });

  it('renames a conversation', () => {
    const { createConversation, renameConversation } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    renameConversation(convId, 'New Title');
    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.title).toBe('New Title');
  });

  it('updates characters list', () => {
    const { createConversation, updateCharacters } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    updateCharacters(convId, ['socrates', 'munger']);
    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.characters).toEqual(['socrates', 'munger']);
  });

  it('updates conversation type when updating characters', () => {
    const { createConversation, updateCharacters } = useConversationStore.getState();
    const convId = createConversation('single', ['socrates']);
    updateCharacters(convId, ['socrates', 'munger', 'feynman']);
    const conv = useConversationStore.getState().getConversation(convId)!;
    expect(conv.type).toBe('roundtable');
  });
});

it('saves guest tasks for this roster and topic without transferring them to a replacement', () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger', 'feynman']);
  const origin = store.addMessage(id, 'user', 'Original question', undefined);
  store.setPanelTasks(id, [
    { id: 'socrates', task: '  Compare the actual\n alternatives. ' },
    { id: 'munger', task: 'Name a recurring maintenance cost' },
    { id: '__moderator__', task: 'Not a guest task' },
  ]);
  const before = store.getConversation(id)!;
  expect(before.panelTasks).toEqual([
    { id: 'socrates', task: 'Compare the actual  alternatives.' },
    { id: 'munger', task: 'Name a recurring maintenance cost' },
  ]);
  expect(store.importConversations([{ ...before, id: 'bad-task', panelTasks: [{ id: 'kant', task: 'Not seated' }] }])).toBe(0);
  expect(store.importConversations([{ ...before, id: 'restored-task' }])).toBe(1);
  expect(store.getConversation('restored-task')!.panelTasks).toEqual(before.panelTasks);

  store.replacePanelist(id, 'munger', 'kant');
  expect(store.getConversation(id)!.panelTasks).toEqual(before.panelTasks!.slice(0, 1));
  store.addMessage(id, 'user', 'New topic', undefined, 'Original question');
  const focus = store.addMessage(id, 'character', 'New topic', '__focus__');
  store.setFocusScope(id, focus, 'replace', 'New topic');
  expect(store.getConversation(id)!.panelTasks).toBeUndefined();
  store.setPanelTasks(id, [{ id: 'kant', task: 'Only applies to the new topic' }]);
  const branch = store.branchConversation(id, origin);
  expect(store.getConversation(branch)!.panelTasks).toBeUndefined();
  const speech = store.addMessage(id, 'character', 'Answer', 'kant');
  store.removeMessagesFrom(id, speech);
  expect(store.getConversation(id)!.panelTasks).toEqual([{ id: 'kant', task: 'Only applies to the new topic' }]);
  store.removeMessagesAfter(id, origin);
  expect(store.getConversation(id)!.panelTasks).toBeUndefined();
});

it('maps cited speech IDs into the copied prefix without touching the original conversation', () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  store.addMessage(id, 'user', 'Original question', undefined);
  const evidence = store.addMessage(id, 'character', 'Consider the short trial.', 'socrates');
  const question = 'What would falsify the trial result?';
  const bearing = 'It changes whether the original plan is viable.';
  const host = store.addMessage(id, 'character', 'Test the trial.', '__moderator__', undefined, {
    speakers: ['munger'], status: 'continue', question, grounding: { statementId: evidence, bearing },
  });
  const later = store.addMessage(id, 'character', 'Later message not copied.', 'munger');
  // An imported or edited transcript can contain a stale reference. Do not
  // copy it into a branch where the referenced statement does not exist.
  store.setModeratorSelection(id, host, {
    speakers: ['munger'], status: 'continue', question, grounding: { statementId: later, bearing },
  });
  const staleBranch = store.getConversation(store.branchConversation(id, host))!;
  expect(staleBranch.messages[2].roundSelection).not.toHaveProperty('grounding');

  store.setModeratorSelection(id, host, {
    speakers: ['munger'], status: 'continue', question, grounding: { statementId: evidence, bearing },
  });
  const branch = store.getConversation(store.branchConversation(id, host))!;
  expect(branch.messages).toHaveLength(3);
  expect(branch.messages[1].id).not.toBe(evidence);
  expect(branch.messages[1].content).toBe('Consider the short trial.');
  expect(branch.messages[2].roundSelection?.grounding).toEqual({ statementId: branch.messages[1].id, bearing });
  expect(store.getConversation(id)!.messages[2].roundSelection?.grounding?.statementId).toBe(evidence);
});
