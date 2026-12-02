export const WRITING_TOPICS = Object.freeze([
  { id: 'daily-life', title: 'Daily life', description: 'Share your routines and everyday moments.', starter: 'What is one small thing that made your day better today?' },
  { id: 'travel', title: 'Travel', description: 'Describe places, plans, and memorable trips.', starter: 'If you could visit any place this year, where would you go and why?' },
  { id: 'work-study', title: 'Work & study', description: 'Practise explaining goals and challenges.', starter: 'What is one skill you would like to improve this year?' },
  { id: 'food', title: 'Food', description: 'Talk about meals, recipes, and preferences.', starter: 'What is a dish you enjoy, and how would you describe it to a friend?' },
  { id: 'movies-books', title: 'Movies & books', description: 'Discuss stories and give your opinion.', starter: 'What story has stayed with you recently, and what did you like about it?' },
  { id: 'technology', title: 'Technology', description: 'Explain ideas and weigh advantages.', starter: 'What piece of technology has changed your daily life the most?' },
  { id: 'health', title: 'Health & habits', description: 'Write about healthy choices and routines.', starter: 'What habit helps you feel your best, and why?' },
  { id: 'open', title: 'Free conversation', description: 'Take the conversation wherever you like.', starter: 'What would you like to talk about today?' },
]);

export function getWritingTopic(id) {
  return WRITING_TOPICS.find((topic) => topic.id === id);
}
