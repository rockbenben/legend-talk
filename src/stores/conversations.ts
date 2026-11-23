import { create } from 'zustand';
import { persist, createJSONStorage, type PersistStorage } from 'zustand/middleware';
import { persistStorage } from '../utils/persistStorage';
import { nanoid } from 'nanoid';
import type { Conversation, Message } from '../types';

interface ConversationState {
  conversations: Conversation[];
  createConversation: (type: 'single' | 'roundtable', characters: string[], title?: string, templateId?: string) => string;
  addMessage: (
    conversationId: string,
    role: 'user' | 'character',
    content: string,
    characterId: string | undefined,
    focusSnapshot?: string,
  ) => string;
  updateMessageContent: (conversationId: string, messageId: string, content: string, deferPersistence?: boolean) => void;
  deleteConversation: (id: string) => void;
  getConversation: (id: string) => Conversation | undefined;
  renameConversation: (id: string, title: string) => void;
  updateCharacters: (id: string, characters: string[]) => void;
  removeMessagesFrom: (conversationId: string, messageId: string) => void;
  removeMessagesAfter: (conversationId: string, messageId: string) => void;
  removeMessagesByCharacterId: (conversationId: string, characterId: string) => void;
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
    (value.focusSnapshot === undefined || typeof value.focusSnapshot === 'string');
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
    (value.templateId === undefined || typeof value.templateId === 'string');
}

export const useConversationStore = create<ConversationState>()(
  persist(
    (set, get) => ({
      conversations: [],

      createConversation: (type, characters, title?, templateId?) => {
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
        };
        set((s) => ({ conversations: [conv, ...s.conversations] }));
        return id;
      },

      addMessage: (conversationId, role, content, characterId, focusSnapshot) => {
        const msgId = nanoid();
        const message: Message = {
          id: msgId,
          role,
          content,
          timestamp: Date.now(),
          ...(characterId && { characterId }),
          ...(focusSnapshot !== undefined && { focusSnapshot }),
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
                    messages: c.messages.map((m) => (m.id === messageId ? { ...m, content } : m)),
                    updatedAt: Date.now(),
                  }
                : c,
            ),
          }));
        } finally {
          deferWrite = wasDeferred;
        }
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
            return { ...c, messages: c.messages.slice(0, idx), updatedAt: Date.now() };
          }),
        }));
      },

      removeMessagesAfter: (conversationId, messageId) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const idx = c.messages.findIndex((m) => m.id === messageId);
            if (idx === -1) return c;
            return { ...c, messages: c.messages.slice(0, idx + 1), updatedAt: Date.now() };
          }),
        }));
      },

      removeMessagesByCharacterId: (conversationId, characterId) => {
        set((s) => ({
          conversations: s.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const filtered = c.messages.filter((m) => m.characterId !== characterId);
            if (filtered.length === c.messages.length) return c;
            return { ...c, messages: filtered, updatedAt: Date.now() };
          }),
        }));
      },

      updateCharacters: (id, characters) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === id
              ? {
                  ...c,
                  characters,
                  type: characters.length > 1 ? 'roundtable' : 'single',
                  updatedAt: Date.now(),
                }
              : c,
          ),
        }));
      },

      branchConversation: (conversationId, fromMessageId) => {
        const source = get().conversations.find((c) => c.id === conversationId);
        if (!source) return '';
        const msgIdx = source.messages.findIndex((m) => m.id === fromMessageId);
        if (msgIdx === -1) return '';
        const newId = nanoid();
        const now = Date.now();
        const branchedMessages = source.messages.slice(0, msgIdx + 1).map((m) => ({
          ...m,
          id: nanoid(),
          timestamp: m.timestamp,
        }));
        const conv: Conversation = {
          id: newId,
          type: source.type,
          characters: [...source.characters],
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
