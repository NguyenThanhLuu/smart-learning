import { WritingSession } from '../models/WritingSession.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { getWritingTopic, WRITING_TOPICS } from '../utils/writing-topics.js';

const tutorSchema = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    needsRewrite: { type: 'BOOLEAN' },
    corrections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          suggestion: { type: 'STRING' },
          explanation: { type: 'STRING' },
        },
        required: ['original', 'suggestion', 'explanation'],
      },
    },
  },
  required: ['reply', 'needsRewrite', 'corrections'],
};

function serializeMessage(message) {
  return {
    id: message._id?.toString(),
    role: message.role,
    text: message.text,
    corrections: message.corrections || [],
    needsRewrite: Boolean(message.needsRewrite),
    createdAt: message.createdAt,
  };
}

function serializeSession(session, includeMessages = false) {
  return {
    id: session._id.toString(),
    topic: session.topic,
    updatedAt: session.updatedAt,
    ...(includeMessages ? { messages: session.messages.map(serializeMessage) } : {}),
  };
}

export function listWritingTopics(_request, response) {
  response.json({ data: WRITING_TOPICS });
}

export async function listWritingSessions(request, response) {
  const sessions = await WritingSession.find({ user: request.user._id })
    .sort({ updatedAt: -1 }).limit(30).select('_id topic updatedAt').lean();
  response.json({ data: sessions.map((session) => serializeSession(session)) });
}

export async function createWritingSession(request, response) {
  const topic = getWritingTopic(request.body.topic);
  if (!topic) throw new ApiError(400, 'Choose a valid writing topic.');
  const session = await WritingSession.create({
    user: request.user._id,
    topic: topic.id,
    messages: [{ role: 'assistant', text: topic.starter }],
  });
  response.status(201).json({ data: serializeSession(session, true) });
}

export async function getWritingSession(request, response) {
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  response.json({ data: serializeSession(session, true) });
}

export async function sendWritingMessage(request, response) {
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  const topic = getWritingTopic(session.topic);
  if (!topic) throw new ApiError(400, 'The conversation topic is invalid.');
  const text = request.body.text.trim();
  const history = session.messages.slice(-12).map((message) => ({
    role: message.role,
    text: message.text.slice(0, 900),
    needsRewrite: Boolean(message.needsRewrite),
    ...(message.corrections?.length ? {
      corrections: message.corrections.slice(0, 3).map((item) => ({
        original: item.original,
        suggestion: item.suggestion,
      })),
    } : {}),
  }));
  const result = await generateGeminiJson({
    operation: 'writing_tutor',
    prompt: `You are a patient English writing tutor for a Vietnamese learner. Topic: ${topic.title}. Keep an engaging conversation about this topic in English. Read the recent conversation JSON: ${JSON.stringify(history)}. Learner's new message: ${JSON.stringify(text)}. Correct meaningful grammar, spelling, and word choice mistakes. Return JSON with reply (a brief, warm English response), corrections (up to 3 items with exact original excerpt, better English suggestion, and a clear concise Vietnamese explanation), and needsRewrite. If mistakes exist, set needsRewrite true, clearly ask the learner to rewrite their sentence, and wait for their revision before moving the topic forward. If the learner is rewriting, check whether they fixed the earlier mistakes and say specifically what remains; if correct, praise the improvement briefly and ask one relevant follow-up question. Do not pretend an incorrect sentence is correct. Do not rewrite the whole message for the learner unless needed to show a correction. Keep reply under 100 words and each explanation under 50 words. Do not include markdown.`,
    schema: tutorSchema,
    maxOutputTokens: 900,
    signal: request.signal,
  });
  const reply = typeof result.reply === 'string' ? result.reply.trim() : '';
  const corrections = Array.isArray(result.corrections) ? result.corrections.slice(0, 3).map((item) => ({
    original: typeof item.original === 'string' ? item.original.trim().slice(0, 400) : '',
    suggestion: typeof item.suggestion === 'string' ? item.suggestion.trim().slice(0, 400) : '',
    explanation: typeof item.explanation === 'string' ? item.explanation.trim().slice(0, 700) : '',
  })) : null;
  if (!reply || reply.length > 2000 || !corrections || corrections.some((item) => !item.original || !item.suggestion || !item.explanation) || typeof result.needsRewrite !== 'boolean' || result.needsRewrite !== (corrections.length > 0)) {
    throw new ApiError(502, 'AI returned an incomplete writing response.');
  }
  const updated = await WritingSession.findOneAndUpdate(
    { _id: session._id, user: request.user._id, revision: session.revision },
    {
      $push: { messages: { $each: [
        { role: 'user', text },
        { role: 'assistant', text: reply, corrections, needsRewrite: result.needsRewrite },
      ], $slice: -80 } },
      $inc: { revision: 1 },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw new ApiError(409, 'This conversation changed. Reload it and try again.');
  response.json({ data: serializeSession(updated, true) });
}
