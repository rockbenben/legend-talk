import { useConversationStore } from '../stores/conversations';

const active = new Map<string, AbortController>();

export function beginConversationTask(id: string) {
  if (active.has(id) || !useConversationStore.getState().getConversation(id)) return;
  const controller = new AbortController();
  active.set(id, controller);
  return controller;
}

export function hasConversationTask(id: string) {
  return active.has(id);
}

export function endConversationTask(id: string, controller: AbortController) {
  if (active.get(id) === controller) active.delete(id);
}

export function stopConversationTask(id: string) {
  active.get(id)?.abort();
}

// Cancel immediately even when the upstream has not produced its first token.
useConversationStore.subscribe(({ conversations }) => {
  for (const [id, controller] of active) {
    if (!conversations.some(conversation => conversation.id === id)) controller.abort();
  }
});
