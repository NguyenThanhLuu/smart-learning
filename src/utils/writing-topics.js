export const WRITING_TOPICS = Object.freeze([
  { id: 'daily-life', title: 'Daily life', description: 'Share your routines and everyday moments.', starter: 'Hi! Ask me anything about daily life.' },
  { id: 'travel', title: 'Travel', description: 'Describe places, plans, and memorable trips.', starter: 'Hi! Ask me anything about travel.' },
  { id: 'work-study', title: 'Work & study', description: 'Practise explaining goals and challenges.', starter: 'Hi! Ask me anything about work or study.' },
  { id: 'food', title: 'Food', description: 'Talk about meals, recipes, and preferences.', starter: 'Hi! Ask me anything about food.' },
  { id: 'movies-books', title: 'Movies & books', description: 'Discuss stories and give your opinion.', starter: 'Hi! Ask me anything about books or movies.' },
  { id: 'technology', title: 'Technology', description: 'Explain ideas and weigh advantages.', starter: 'Hi! Ask me anything about technology.' },
  { id: 'health', title: 'Health & habits', description: 'Write about healthy choices and routines.', starter: 'Hi! Ask me anything about health or habits.' },
  { id: 'open', title: 'Free conversation', description: 'Take the conversation wherever you like.', starter: 'Hi! Ask me anything you would like to learn about.' },
]);

export function getWritingTopic(id) {
  return WRITING_TOPICS.find((topic) => topic.id === id);
}
