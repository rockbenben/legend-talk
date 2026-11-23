import { create } from 'zustand';
import { useConversationStore } from '../stores/conversations';
import { presetCharacters } from '../characters/presets';
import { buildSystemPrompt, resolveProvider, streamResponse } from '../utils/prompt';
import { beginConversationTask, endConversationTask, hasConversationTask, stopConversationTask } from '../utils/conversationTasks';
import type { ChatParams } from '../types';
import i18n from '../i18n';

interface FailedReply {
  anchorId?: string;
  messageId?: string;
}

interface ChatState {
  isGenerating: boolean;
  error: string | null;
  failed?: FailedReply;
}

const idle: ChatState = { isGenerating: false, error: null };
const useChatState = create<Record<string, ChatState>>(() => ({}));

async function generate(id: string, content?: string, failed?: FailedReply) {
  const store = useConversationStore.getState();
  if (hasConversationTask(id) || !store.getConversation(id)) return;
  if (content) store.addMessage(id, 'user', content, undefined);
  const conv = store.getConversation(id);
  if (!conv) return;
  const anchorId = conv.messages.slice(-1)[0]?.id;
  if (failed && failed.anchorId !== anchorId) return;
  const character = presetCharacters.find(c => c.id === conv.characters[0]);
  const provider = resolveProvider();
  if (!character || !provider) {
    useChatState.setState({
      [id]: { ...idle, error: i18n.t(character ? 'chat.noApiKey' : 'common.somethingWrong'), failed: { anchorId, messageId: failed?.messageId } },
    });
    return;
  }

  const controller = beginConversationTask(id);
  if (!controller) return;
  useChatState.setState({ [id]: { ...idle, isGenerating: true } });
  const messages: ChatParams['messages'] = [
    { role: 'system', content: buildSystemPrompt(character.systemPrompt, provider.lang) },
  ];
  for (const msg of conv.messages) {
    if (msg.id === failed?.messageId || !msg.content.trim()) continue;
    if (msg.role === 'character' && (!msg.characterId || msg.characterId.startsWith('__'))) continue;
    messages.push({ role: msg.role === 'user' ? 'user' : 'assistant', content: msg.content });
  }
  const messageId = failed?.messageId ?? store.addMessage(id, 'character', '', character.id);
  try {
    await streamResponse(id, character.id, messages, provider, controller.signal, messageId);
    useChatState.setState({ [id]: idle });
  } catch (err) {
    useChatState.setState({
      [id]: controller.signal.aborted ? idle : {
        isGenerating: false,
        error: err instanceof Error ? err.message : i18n.t('common.error', { message: '' }),
        failed: { anchorId: messageId, messageId },
      },
    });
  } finally {
    endConversationTask(id, controller);
  }
}

export function useChat(activeConversationId: string) {
  const state = useChatState(s => s[activeConversationId] ?? idle);
  const canRetry = !!state.failed && state.failed.anchorId === useConversationStore.getState()
    .getConversation(activeConversationId)?.messages.slice(-1)[0]?.id;
  return {
    sendMessage: (id: string, content: string) => generate(id, content),
    regenerate: (id: string) => generate(id),
    stop: () => stopConversationTask(activeConversationId),
    retryFailed: () => state.failed && generate(activeConversationId, undefined, state.failed),
    canRetry,
    isGenerating: state.isGenerating,
    error: state.error,
  };
}
