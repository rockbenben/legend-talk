import { create } from 'zustand';
import { persist, createJSONStorage, type PersistStorage } from 'zustand/middleware';
import { persistStorage } from '../utils/persistStorage';
import { nanoid } from 'nanoid';
import { historyPrefix, prepareFocusChange } from '../utils/roundtableHistory';
import type { Conversation, Message, PanelTask, RoundSelection, RoundtableBrief, RoundtableFocusMode } from '../types';
import { focusDraft, isRoundSelection, isRoundtableBrief, MAX_PANEL_TASK_LENGTH, MAX_ROUNDTABLE_PARTICIPANTS, panelTasksForRoster } from '../utils/roundtable';

interface ConversationState {
  conversations: Conversation[];
  createConversation: (type: 'single' | 'roundtable', characters: string[], title?: string, templateId?: string, roundtableMode?: Conversation['roundtableMode']) => string;
  addMessage: (
    conversationId: string,
    role: 'user' | 'character',
    content: string,
    characterId: string | undefined,
    focusSnapshot?: string,
    roundSelection?: RoundSelection,
  ) => string;
  setModeratorSelection: (conversationId: string, messageId: string, selection: RoundSelection) => void;
  setFocusScope: (conversationId: string, cardId: string, mode: RoundtableFocusMode, root: string) => void;
  reopenIntervention: (conversationId: string, messageId: string) => void;
  resumeRoundSpeech: (conversationId: string, messageId: string, selection: RoundSelection) => void;
  completeRoundSpeech: (conversationId: string, messageId: string) => void;
  updateMessageContent: (conversationId: string, messageId: string, content: string, deferPersistence?: boolean) => void;
  deleteConversation: (id: string) => void;
  getConversation: (id: string) => Conversation | undefined;
  renameConversation: (id: string, title: string) => void;
  updateCharacters: (id: string, characters: string[], brief?: RoundtableBrief) => void;
  setPanelTasks: (id: string, tasks: PanelTask[]) => void;
  replacePanelist: (id: string, from: string, to: string) => void;
  removeMessagesFrom: (conversationId: string, messageId: string) => void;
  removeMessagesAfter: (conversationId: string, messageId: string) => void;
  stageChairFocus: (conversationId: string, content: string) => void;
  branchConversation: (conversationId: string, fromMessageId: string) => string;
  importConversations: (conversations: unknown[]) => number;
}

const jsonStorage = createJSONStorage<ConversationState>(() => persistStorage)!;
let deferWrite = false;
let pending: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function cancelPendingWrite() {
  clearTimeout(timer);
  timer = undefined;
  pending = undefined;
}

export function flushConversationStorage() {
  const write = pending;
  cancelPendingWrite();
  write?.();
}

window.addEventListener('pagehide', flushConversationStorage);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushConversationStorage();
});

const conversationStorage: PersistStorage<ConversationState> = {
  getItem: jsonStorage.getItem,
  setItem(name, value) {
    if (!deferWrite) {
      cancelPendingWrite();
      return jsonStorage.setItem(name, value);
    }
    pending = () => { void jsonStorage.setItem(name, value); };
    timer ??= setTimeout(flushConversationStorage, 400);
  },
  removeItem(name) {
    cancelPendingWrite();
    return jsonStorage.removeItem(name);
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isMessage(value: unknown): value is Message {
  return isRecord(value) && typeof value.id === 'string' &&
    (value.role === 'user' || value.role === 'character') &&
    typeof value.content === 'string' && Number.isFinite(value.timestamp) &&
    (value.characterId === undefined || typeof value.characterId === 'string') &&
    (value.focusSnapshot === undefined || typeof value.focusSnapshot === 'string') &&
    (value.focusMode === undefined || value.focusMode === 'refine' || value.focusMode === 'replace') &&
    (value.focusRoot === undefined || typeof value.focusRoot === 'string') &&
    (value.focusDirective === undefined || (value.role === 'user' && typeof value.focusDirective === 'string')) &&
    (value.roundSelection === undefined || (value.role === 'character' && isRoundSelection(value.roundSelection))) &&
    (value.moderatorPending === undefined || (value.characterId === '__moderator__' && value.moderatorPending === true)) &&
    (value.roundSpeechComplete === undefined || (value.role === 'character' && value.roundSpeechComplete === true));
}

function isConversation(value: unknown): value is Conversation {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0 &&
    (value.type === 'single' || value.type === 'roundtable') &&
    Array.isArray(value.characters) && value.characters.every(id => typeof id === 'string') &&
    Array.isArray(value.messages) && value.messages.every(isMessage) &&
    new Set(value.messages.map(m => m.id)).size === value.messages.length &&
    Number.isFinite(value.createdAt) && Number.isFinite(value.updatedAt) &&
    (value.title === undefined || typeof value.title === 'string') &&
    (value.defaultTitle === undefined || typeof value.defaultTitle === 'string') &&
    (value.templateId === undefined || typeof value.templateId === 'string') &&
    (value.roundtableMode === undefined || value.roundtableMode === 'adaptive') &&
    (value.roundtableBrief === undefined || isRoundtableBrief(value.roundtableBrief)) &&
    (value.panelTasks === undefined || (Array.isArray(value.panelTasks) &&
      value.panelTasks.length <= MAX_ROUNDTABLE_PARTICIPANTS &&
      value.panelTasks.every(entry => isRecord(entry) && typeof entry.id === 'string' &&
        (value.characters as string[]).includes(entry.id) && !entry.id.startsWith('__') &&
        typeof entry.task === 'string' && !!entry.task.trim() && entry.task.length <= MAX_PANEL_TASK_LENGTH &&
        !/[\u0000-\u001f]/.test(entry.task)) &&
      new Set(value.panelTasks.map(entry => entry.id)).size === value.panelTasks.length)) &&
    (value.pendingPanelists === undefined || (Array.isArray(value.pendingPanelists)
      && value.pendingPanelists.length <= MAX_ROUNDTABLE_PARTICIPANTS
      && value.pendingPanelists.every(id => typeof id === 'string' && (value.characters as string[]).includes(id))));
}

// Tasks belong to the current agenda. Earlier agendas have no saved task history.
function panelTasksAtPrefix(conv: Conversation, end: number) {
  if (!conv.panelTasks?.length) return undefined;
  return conv.messages.slice(end).some(m => m.role === 'user' && m.focusMode === 'replace')
    ? undefined : conv.panelTasks;
}

function truncateConversation(conv: Conversation, end: number): Conversation {
  return {
    ...conv, messages: historyPrefix(conv.messages, end),
    panelTasks: panelTasksAtPrefix(conv, end), updatedAt: Date.now(),
  };
}

export const useConversationStore = create<ConversationState>()(
  persist(
    (set, get) => ({
      conversations: [],

      createConversation: (type, characters, title?, templateId?, roundtableMode?) => {
        const id = nanoid();
        const now = Date.now();
        const conv: Conversation = {
          id,
          type,
          characters,
          messages: [],
          createdAt: now,
          updatedAt: now,
          ...(title && { title, defaultTitle: title }),
          ...(templateId && { templateId }),
          ...(roundtableMode && { roundtableMode }),
        };
        set((s) => ({ conversations: [conv, ...s.conversations] }));
        return id;
      },

      addMessage: (conversationId, role, content, characterId, focusSnapshot, roundSelection) => {
        const msgId = nanoid();
        const message: Message = {
          id: msgId,
          role,
          content,
          timestamp: Date.now(),
          ...(characterId && { characterId }),
          ...(focusSnapshot !== undefined && { focusSnapshot }),
          ...(roundSelection && { roundSelection }),
          ...(characterId === '__moderator__' && !content && !roundSelection && { moderatorPending: true }),
        };
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const updated: Conversation = {
              ...c,
              messages: [...c.messages, message],
              updatedAt: Date.now(),
            };
            if (!c.title && role === 'user' && content) {
              // Code-point-safe truncation — .slice() on UTF-16 units can split a
              // surrogate pair (emoji) and leave a lone surrogate (renders as �).
              updated.title = [...content].slice(0, 29).join('');
            }
            return updated;
          }),
        }));
        return msgId;
      },

      updateMessageContent: (conversationId, messageId, content, deferPersistence = false) => {
        const conv = get().getConversation(conversationId);
        if (!conv?.messages.some(m => m.id === messageId && m.content !== content)) return;
        const wasDeferred = deferWrite;
        deferWrite = deferPersistence;
        try {
          set((s) => ({
            conversations: s.conversations.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    messages: c.messages.map((m) => (m.id === messageId ? {
                      ...m, content,
                      // A chair edit replaces the moderator's question, not the recorded seats.
                      ...(m.characterId === '__moderator__' && m.roundSelection && !deferPersistence
                        ? { roundSelection: { speakers: m.roundSelection.speakers, question: '' } } : {}),
                    } : m)),
                    updatedAt: Date.now(),
                  }
                : c,
            ),
          }));
        } finally {
          deferWrite = wasDeferred;
        }
      },

      setModeratorSelection: (conversationId, messageId, selection) => {
        const conv = get().getConversation(conversationId);
        if (!conv?.messages.some(m => m.id === messageId && m.characterId === '__moderator__' && m.content.trim())) return;
        set(s => ({ conversations: s.conversations.map(c => c.id !== conversationId ? c : {
          ...c,
          messages: c.messages.map(m => m.id === messageId ? { ...m, moderatorPending: undefined, roundSelection: selection } : m),
        }) }));
      },

      reopenIntervention: (conversationId, messageId) => {
        const conv = get().getConversation(conversationId);
        if (!conv) return;
        const index = conv.messages.findIndex(m => m.id === messageId);
        const msg = conv.messages[index];
        if (msg?.role !== 'user' || msg.focusSnapshot === undefined) return;

        // Rewind before the decision so a replacement also drops its guest tasks.
        // Keep the chair's original message and snapshot, with no confirmed scope.
        const prior = truncateConversation(conv, index);
        const draft = { ...msg };
        delete draft.focusMode;
        delete draft.focusRoot;
        delete draft.focusDirective;
        const card: Message = {
          id: nanoid(), role: 'character', characterId: '__focus__',
          content: focusDraft(msg.focusSnapshot, msg.content), timestamp: prior.updatedAt,
        };
        const messages = [...prior.messages.filter(m => m.characterId !== '__focus__'), draft, card];
        set(s => ({ conversations: s.conversations.map(c => c.id === conversationId ? { ...prior, messages } : c) }));
      },

      setFocusScope: (conversationId, cardId, mode, root) => {
        const conv = get().getConversation(conversationId);
        const index = conv?.messages.findIndex(msg => msg.id === cardId && msg.characterId === '__focus__') ?? -1;
        if (!conv || index < 0) return;
        // Keep the reset boundary on the chair message even after a later
        // intervention replaces the currently visible focus card.
        const directive = conv.messages.slice(0, index).reverse().find(msg => msg.role === 'user');
        set(s => ({ conversations: s.conversations.map(c => c.id !== conversationId ? c : {
          ...c, ...(mode === 'replace' && { panelTasks: undefined }),
          messages: c.messages.map(m => m.id === cardId || m.id === directive?.id
            ? { ...m, focusMode: mode, focusRoot: root,
                ...(m.id === directive?.id && { focusDirective: conv.messages[index].content.trim() }),
              } : m),
        }) }));
      },

      resumeRoundSpeech: (conversationId, messageId, selection) => {
        set(s => ({ conversations: s.conversations.map(c => c.id !== conversationId ? c : {
          ...c,
          messages: c.messages.map(m => {
            if (m.id !== messageId || m.roundSpeechComplete || !m.characterId) return m;
            if (m.characterId === '__moderator__') return { ...m, moderatorPending: true };
            return selection.speakers.includes(m.characterId) ? { ...m, roundSelection: selection } : m;
          }),
        }) }));
      },

      completeRoundSpeech: (conversationId, messageId) => {
        const speech = get().getConversation(conversationId)?.messages.find(m => m.id === messageId);
        if (!speech?.roundSelection || !speech.content.trim()) return;
        set(s => ({ conversations: s.conversations.map(c => c.id !== conversationId ? c : {
          ...c,
          messages: c.messages.map(m => m.id === messageId ? { ...m, roundSpeechComplete: true } : m),
          pendingPanelists: c.pendingPanelists?.filter(id => id !== speech.characterId),
        }) }));
      },

      deleteConversation: (id) => {
        set((s) => ({
          conversations: s.conversations.filter((c) => c.id !== id),
        }));
      },

      getConversation: (id) => {
        return get().conversations.find((c) => c.id === id);
      },

      renameConversation: (id, title) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === id ? { ...c, title, updatedAt: Date.now() } : c,
          ),
        }));
      },

      removeMessagesFrom: (conversationId, messageId) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const idx = c.messages.findIndex((m) => m.id === messageId);
            if (idx === -1) return c;
            return truncateConversation(c, idx);
          }),
        }));
      },

      removeMessagesAfter: (conversationId, messageId) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const idx = c.messages.findIndex((m) => m.id === messageId);
            if (idx === -1) return c;
            return truncateConversation(c, idx + 1);
          }),
        }));
      },

      stageChairFocus: (conversationId, content) => {
        // Archive the old scope and create both new messages in one persisted update.
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const { history, snapshot } = prepareFocusChange(c.messages);
            const timestamp = Date.now();
            const messages: Message[] = [
              ...history,
              { id: nanoid(), role: 'user', content, focusSnapshot: snapshot, timestamp },
              { id: nanoid(), role: 'character', characterId: '__focus__', content: focusDraft(snapshot, content), timestamp },
            ];
            return { ...c, messages, updatedAt: timestamp };
          }),
        }));
      },

      setPanelTasks: (id, tasks) => {
        const current = get().getConversation(id);
        if (!current || current.characters.length < 2) return;
        const panelTasks = panelTasksForRoster(tasks, current.characters);
        set(s => ({ conversations: s.conversations.map(c => c.id !== id ? c : {
          ...c, panelTasks: panelTasks.length ? panelTasks : undefined, updatedAt: Date.now(),
        }) }));
      },

      updateCharacters: (id, ids, brief) => {
        const characters = [...new Set(ids)].slice(0, MAX_ROUNDTABLE_PARTICIPANTS);
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === id
              ? {
                  ...c,
                  characters,
                  panelTasks: characters.length > 1 ? c.panelTasks?.filter(task => characters.includes(task.id)) : undefined,
                  pendingPanelists: c.characters.length > 1 && c.messages.some(m => m.role === 'user')
                    ? [...new Set([...(c.pendingPanelists ?? []).filter(id => characters.includes(id)),
                        ...characters.filter(id => !c.characters.includes(id))])]
                    : c.pendingPanelists?.filter(id => characters.includes(id)),
                  ...(brief && { roundtableBrief: brief }),
                  type: characters.length > 1 ? 'roundtable' : 'single',
                  updatedAt: Date.now(),
                }
              : c,
          ),
        }));
      },

      replacePanelist: (id, from, to) => {
        const current = get().getConversation(id);
        if (!current || current.characters.length < 2 || !current.characters.includes(from)
            || !to || to.startsWith('__') || current.characters.includes(to)) return;
        set(s => ({ conversations: s.conversations.map(c => c.id !== id ? c : {
          ...c,
          characters: c.characters.map(seat => seat === from ? to : seat),
          panelTasks: c.panelTasks?.filter(task => task.id !== from),
          pendingPanelists: [...new Set([...(c.pendingPanelists ?? []).filter(seat => seat !== from), to])],
          updatedAt: Date.now(),
        }) }));
      },

      branchConversation: (conversationId, fromMessageId) => {
        const source = get().conversations.find((c) => c.id === conversationId);
        if (!source) return '';
        const msgIdx = source.messages.findIndex((m) => m.id === fromMessageId);
        if (msgIdx === -1) return '';
        const newId = nanoid();
        const now = Date.now();
        const prefix = historyPrefix(source.messages, msgIdx + 1, 'branch');
        const branchedIds = new Map(prefix.map(m => [m.id, nanoid()]));
        const branchedMessages = prefix.map(m => {
          const copy = { ...m, id: branchedIds.get(m.id)! };
          if (!m.roundSelection?.grounding) return copy;
          // The new conversation owns its copies of the earlier statements.
          // A reference is retained only if its source was copied, too.
          const { grounding, ...selection } = m.roundSelection;
          const statementId = branchedIds.get(grounding.statementId);
          return {
            ...copy,
            roundSelection: { ...selection, ...(statementId && { grounding: { ...grounding, statementId } }) },
          };
        });
        const conv: Conversation = {
          id: newId,
          type: source.type,
          characters: [...source.characters],
          ...(source.roundtableMode && { roundtableMode: source.roundtableMode }),
          ...(source.roundtableBrief && { roundtableBrief: source.roundtableBrief }),
          panelTasks: panelTasksAtPrefix(source, msgIdx + 1)?.map(task => ({ ...task })),
          ...(source.pendingPanelists && { pendingPanelists: [...source.pendingPanelists] }),
          messages: branchedMessages,
          title: (source.title || '') + ' (branch)',
          createdAt: now,
          updatedAt: now,
        };
        set((s) => ({ conversations: [conv, ...s.conversations] }));
        return newId;
      },
      importConversations: (imported) => {
        const existing = get().conversations;
        const existingIds = new Set(existing.map((c) => c.id));
        const newConvs: Conversation[] = [];
        for (const item of imported) {
          if (!isConversation(item) || existingIds.has(item.id)) continue;
          existingIds.add(item.id);
          newConvs.push(item);
        }
        if (newConvs.length > 0) {
          set({ conversations: [...newConvs, ...existing] });
        }
        return newConvs.length;
      },
    }),
    { name: 'legend-talk-conversations', storage: conversationStorage },
  ),
);
