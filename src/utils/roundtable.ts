import type { Message } from '../types';

export function getRoundOpeners(messages?: readonly Pick<Message, 'role' | 'characterId'>[]): Map<number, number> {
  const openers = new Map<number, number>();
  messages?.forEach((message, index) => {
    const previous = messages[index - 1];
    if (message.role === 'character' && message.characterId && !message.characterId.startsWith('__')
      && (!previous || previous.role === 'user' || previous.characterId === '__moderator__' || previous.characterId === '__focus__')) {
      openers.set(index, openers.size + 1);
    }
  });
  return openers;
}
