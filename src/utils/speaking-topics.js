import { WRITING_TOPICS } from './writing-topics.js';

export const FREE_CHAT_TOPIC = 'free-chat';
export const SPEAKING_TOPICS = [];

export function getSpeakingTopic(id) {
  if (id === FREE_CHAT_TOPIC) return { id, title: 'Conversation with Lisa' };
  return WRITING_TOPICS.find((topic) => topic.id === id);
}
