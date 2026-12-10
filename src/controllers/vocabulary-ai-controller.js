import { Vocabulary } from '../models/Vocabulary.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { getNativeLanguage } from '../utils/native-language.js';
import { formatVocabularyMeaning, getVocabularyMeaningInstruction, getVocabularyMeaningSchema } from '../utils/vocabulary-meaning.js';

export async function suggestVocabulary(request, response) {
  const word = request.body.name.trim().replace(/\s+/gu, ' ');
  const language = getNativeLanguage(request);
  const existing = await Vocabulary.exists({ name: word.toLowerCase(), user: request.user._id });
  if (existing) throw new ApiError(409, 'This word is already saved.');
  const result = await generateGeminiJson({
    operation: 'vocabulary_suggestion',
    prompt: `Help a ${language.name} learner add this English word or phrase to their vocabulary. Input: ${JSON.stringify(word)}. Return only a JSON object. pronunciation: broad General American IPA for the complete input, without surrounding slashes; include stress and final sounds such as /s/ or /z/. ${getVocabularyMeaningInstruction(word, language.name)} With no sentence context, prefer common meanings. Do not invent a context or add explanations.`,
    schema: getVocabularyMeaningSchema(word),
    maxOutputTokens: 360,
    validateResult: (value) => Boolean(value.pronunciation?.trim() && formatVocabularyMeaning(word, value)),
    signal: request.signal,
  });
  const pronounce = typeof result.pronunciation === 'string'
    ? result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ')
    : '';
  const meaning = formatVocabularyMeaning(word, result);
  if (!pronounce || !meaning || pronounce.length > 500 || meaning.length > 2000) {
    throw new ApiError(502, 'AI returned an incomplete vocabulary suggestion.');
  }
  response.json({ data: { pronounce, meaning } });
}
