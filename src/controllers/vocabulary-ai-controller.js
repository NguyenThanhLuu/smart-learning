import { Vocabulary } from '../models/Vocabulary.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { getNativeLanguage } from '../utils/native-language.js';

const suggestionSchema = {
  type: 'OBJECT',
  properties: {
    pronunciation: { type: 'STRING' },
    meaning: { type: 'STRING' },
  },
  required: ['pronunciation', 'meaning'],
};

export async function suggestVocabulary(request, response) {
  const word = request.body.name.trim().replace(/\s+/gu, ' ');
  const language = getNativeLanguage(request);
  const existing = await Vocabulary.exists({ name: word.toLowerCase(), user: request.user._id });
  if (existing) throw new ApiError(409, 'This word is already saved.');
  const result = await generateGeminiJson({
    operation: 'vocabulary_suggestion',
    prompt: `Help a ${language.name} learner add this English word or phrase to their vocabulary. Input: ${JSON.stringify(word)}. Return only a JSON object. pronunciation: broad General American IPA for the complete input, without surrounding slashes; include stress and final sounds such as /s/ or /z/. meaning: a concise, natural ${language.name} meaning. With no sentence context, use the most common meaning. Do not invent a context or add explanations.`,
    schema: suggestionSchema,
    maxOutputTokens: 220,
    signal: request.signal,
  });
  const pronounce = typeof result.pronunciation === 'string'
    ? result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ')
    : '';
  const meaning = typeof result.meaning === 'string' ? result.meaning.trim() : '';
  if (!pronounce || !meaning || pronounce.length > 500 || meaning.length > 2000) {
    throw new ApiError(502, 'AI returned an incomplete vocabulary suggestion.');
  }
  response.json({ data: { pronounce, meaning } });
}
