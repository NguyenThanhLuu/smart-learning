import { ApiError } from './api-error.js';
import { generateGeminiJson } from './gemini-json.js';
import { getNativeLanguage } from './native-language.js';

const answerSchema = {
  type: 'OBJECT',
  properties: { reply: { type: 'STRING' } },
  required: ['reply'],
};

export async function answerSelectionQuestion(request, { text, context }) {
  const language = getNativeLanguage(request);
  const result = await generateGeminiJson({
    operation: 'selection_question',
    invalidResponseMessage: 'The tutor answer was interrupted. Please ask again.',
    prompt: `You are a patient English tutor for a ${language.name} learner. Answer the learner's actual question about the selected English. Explain sentence structure, grammar, word choice, or meaning using the original context. Be accurate and concrete; when relevant, identify the role of each part and give one short example. Reply in ${language.name}, but keep quoted English examples in English. The learner may ask follow-up questions in English or their native language. Do not grade their question, change the topic, or invent details outside the source. Selected English: ${JSON.stringify(text)}. Source context: ${JSON.stringify(context)}. Recent popup conversation: ${JSON.stringify(request.body.history)}. Current question: ${JSON.stringify(request.body.question)}. Return JSON with reply only, without markdown.`,
    schema: answerSchema,
    maxOutputTokens: 1100,
    temperature: 0.2,
    signal: request.signal,
  });
  const reply = typeof result.reply === 'string' ? result.reply.trim() : '';
  if (!reply || reply.length > 2000) throw new ApiError(502, 'The tutor could not answer that question. Please try again.');
  return reply;
}
