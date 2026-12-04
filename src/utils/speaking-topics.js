import { WRITING_TOPICS } from './writing-topics.js';

export const SPEAKING_TOPICS = WRITING_TOPICS.map(({ id, title, starter }) => ({
  id,
  title,
  starter,
}));

export function getSpeakingTopic(id) {
  return SPEAKING_TOPICS.find((topic) => topic.id === id);
}
