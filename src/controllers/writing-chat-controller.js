import { WritingSession } from '../models/WritingSession.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { getWritingTopic, WRITING_TOPICS } from '../utils/writing-topics.js';
import { getNativeLanguage } from '../utils/native-language.js';
import { answerSelectionQuestion } from '../utils/answer-selection-question.js';
import { buildDailyWritingSummary, getWritingDayBounds, isDailyWritingSummaryRequest } from '../utils/daily-writing-summary.js';
import { conversationHistory } from './conversation-history.js';

const selectionSchema = {
  type: 'OBJECT',
  properties: {
    pronunciation: { type: 'STRING' },
    meaning: { type: 'STRING' },
  },
  required: ['pronunciation', 'meaning'],
};

async function getWritingSelectionContext(request) {
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  const messageIndex = session.messages.findIndex((item) => item._id?.toString() === request.body.messageId);
  if (messageIndex < 0) throw new ApiError(404, 'This message could not be found.');
  const message = session.messages[messageIndex];
  const text = request.body.text.replace(/\s+/gu, ' ');
  const availableText = [
    message.text, message.correctedAnswer, message.rewriteSourceText,
    ...(message.corrections || []).flatMap(({ original, suggestion }) => [original, suggestion]),
  ].filter(Boolean).map((value) => value.replace(/\s+/gu, ' '));
  if (!availableText.some((value) => value.includes(text))) {
    throw new ApiError(400, 'Select English text from one chat message and try again.');
  }
  const context = session.messages.slice(Math.max(0, messageIndex - 1), messageIndex + 2)
    .map((item) => ({
      role: item.role,
      text: item.text.slice(0, 700),
      ...(item.correctedAnswer ? { correctedAnswer: item.correctedAnswer.slice(0, 700) } : {}),
    }));
  return { text, context };
}

export async function askWritingSelection(request, response) {
  const { text, context } = await getWritingSelectionContext(request);
  const reply = await answerSelectionQuestion(request, { text, context });
  response.json({ data: { reply } });
}

export async function explainWritingSelection(request, response) {
  const { text, context } = await getWritingSelectionContext(request);
  const language = getNativeLanguage(request);
  const result = await generateGeminiJson({
    operation: 'writing_selection',
    prompt: `Help a ${language.name} learner understand the selected English in this writing tutor conversation. Selected English: ${JSON.stringify(text)}. Nearby chat context, used only to choose the correct meaning: ${JSON.stringify(context)}. Return pronunciation as a broad General American English IPA transcription of only the selected word or phrase, without surrounding slashes. Return meaning as a natural ${language.name} translation of only the selected text, accurate to the conversation. Do not translate or summarize the surrounding messages. Include grammatical endings in IPA, such as final /s/ or /z/.`,
    schema: selectionSchema,
    maxOutputTokens: 600,
    temperature: 0.2,
    signal: request.signal,
  });
  if (typeof result.pronunciation !== 'string' || typeof result.meaning !== 'string' || !result.pronunciation.trim() || !result.meaning.trim()) {
    throw new ApiError(502, 'The tutor could not translate this selection. Please try again.');
  }
  response.json({ data: {
    text,
    pronounce: result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ').trim(),
    meaning: result.meaning.trim(),
  } });
}

const tutorSchema = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    revisionAccepted: { type: 'BOOLEAN' },
    nextQuestion: { type: 'STRING' },
    correctedAnswer: { type: 'STRING' },
    isClarification: { type: 'BOOLEAN' },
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
  required: ['reply', 'isClarification', 'revisionAccepted', 'nextQuestion', 'corrections', 'correctedAnswer'],
};

function serializeMessage(message) {
  return {
    id: message._id?.toString(),
    role: message.role,
    text: message.text,
    corrections: message.corrections || [],
    needsRewrite: Boolean(message.needsRewrite),
    correctedAnswer: message.correctedAnswer || '',
    rewriteSourceText: message.rewriteSourceText || '',
    createdAt: message.createdAt,
  };
}

function serializeSession(session, includeMessages = false) {
  return {
    id: session._id.toString(),
    topic: session.topic,
    subject: session.subject || '',
    title: session.title || '',
    updatedAt: session.updatedAt,
    ...(includeMessages ? { messages: session.messages.map(serializeMessage) } : {}),
  };
}

export const writingHistory = conversationHistory(WritingSession, serializeSession, { topic: { $ne: 'language-questions' } });

export function listWritingTopics(_request, response) {
  response.json({ data: WRITING_TOPICS });
}

export async function listWritingSessions(request, response) {
  const sessions = await WritingSession.find({ user: request.user._id, topic: { $ne: 'language-questions' } })
    .sort({ updatedAt: -1 }).select('_id topic subject title updatedAt').lean();
  response.json({ data: sessions.map((session) => serializeSession(session)) });
}

export async function createWritingSession(request, response) {
  const subject = request.body.subject?.trim().replace(/\s+/gu, ' ') || '';
  const topic = getWritingTopic(subject ? 'open' : request.body.topic);
  if (!topic) throw new ApiError(400, 'Choose a valid writing topic.');
  const session = await WritingSession.create({
    user: request.user._id,
    topic: topic.id,
    ...(subject ? { subject, title: subject } : {}),
    messages: [{ role: 'assistant', text: subject
      ? `Let's write about ${subject}. Write a few sentences about it, and I'll help you improve them.`
      : topic.starter }],
  });
  response.status(201).json({ data: serializeSession(session, true) });
}

export async function getWritingSession(request, response) {
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  response.json({ data: serializeSession(session, true) });
}

export async function sendWritingMessage(request, response) {
  const language = getNativeLanguage(request);
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  const selectedTopic = getWritingTopic(session.topic);
  const topic = selectedTopic && { ...selectedTopic, title: JSON.stringify(session.subject || selectedTopic.title) };
  if (!topic) throw new ApiError(400, 'The conversation topic is invalid.');
  const text = request.body.text.trim();
  const lastTutorMessage = [...session.messages].reverse().find((message) => message.role === 'assistant');
  const pendingRewrite = Boolean(lastTutorMessage?.needsRewrite);
  const latestLearnerMessage = [...session.messages].reverse().find((message) => message.role === 'user');
  const rewriteSourceText = pendingRewrite
    ? lastTutorMessage.rewriteSourceText || latestLearnerMessage?.text || ''
    : '';
  const outstandingCorrections = pendingRewrite
    ? [...session.messages].reverse().find((message) => message.role === 'assistant' && message.needsRewrite && message.corrections?.length)?.corrections || []
    : [];
  if (isDailyWritingSummaryRequest(text)) {
    const { start, end } = getWritingDayBounds(request.body);
    const dailySessions = await WritingSession.find({
      user: request.user._id,
      'messages.createdAt': { $gte: start, $lt: end },
    }).select('topic messages').lean();
    const summary = buildDailyWritingSummary(dailySessions, { start, end }, language.code);
    const updated = await WritingSession.findOneAndUpdate(
      { _id: session._id, user: request.user._id, revision: session.revision },
      {
        $push: { messages: { $each: [
          { role: 'user', text },
          { role: 'assistant', text: summary, corrections: [], needsRewrite: pendingRewrite,
            correctedAnswer: pendingRewrite ? lastTutorMessage.correctedAnswer || '' : '',
            rewriteSourceText: pendingRewrite ? rewriteSourceText : '' },
        ], $slice: -200 } },
        $inc: { revision: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!updated) throw new ApiError(409, 'This conversation changed. Reload it and try again.');
    response.json({ data: serializeSession(updated, true) });
    return;
  }
  const history = session.messages.slice(-8).map((message) => ({
    role: message.role,
    text: message.text.slice(0, 900),
    needsRewrite: Boolean(message.needsRewrite),
    ...(message.rewriteSourceText ? { rewriteSourceText: message.rewriteSourceText } : {}),
    ...(message.corrections?.length ? {
      corrections: message.corrections.map((item) => ({
        original: item.original,
        suggestion: item.suggestion,
      })),
    } : {}),
  }));
  const result = await generateGeminiJson({
    operation: 'writing_tutor',
    invalidResponseMessage: 'The tutor response was cut off or could not be read. Please send your message again.',
    prompt: `You are a rigorous but respectful English writing tutor for a ${language.name} learner. Topic: ${topic.title}. Inspect every sentence in the learner's new answer for objective errors, including small spelling, grammar, tense, articles, prepositions, agreement, capitalization, punctuation, and contextually wrong words. Do not mark valid English as wrong merely because another style sounds nicer. Report EVERY distinct error in corrections; never stop at three. Each correction must quote the exact mistaken excerpt, show the minimal correct replacement, and explain the rule concisely in ${language.name}. If several errors overlap, group them into one clear correction without omitting any issue. Do not silently fix an error or claim an incorrect answer is correct. When there are errors, correctedAnswer must be the learner's COMPLETE answer in natural English with every error fixed and the original meaning preserved, not just a corrected fragment; otherwise return an empty string. Recent conversation JSON: ${JSON.stringify(history)}. Previous answer needs a rewrite: ${pendingRewrite}. ${pendingRewrite ? `Answer awaiting revision: ${JSON.stringify(rewriteSourceText)}. Correct complete answer: ${JSON.stringify(lastTutorMessage?.correctedAnswer || '')}. Outstanding corrections: ${JSON.stringify(outstandingCorrections)}. If the learner asks a question about the correction, grammar, vocabulary, or their intended meaning in Vietnamese or English instead of attempting a complete rewrite, set isClarification true. Answer that question clearly in ${language.name}, give a brief example if helpful, and ask them to rewrite the same complete answer again. For a clarification, return corrections [], correctedAnswer '', revisionAccepted false, and nextQuestion ''. Do not grade the wording of their question or move to a new topic. Otherwise set isClarification false. The next message must rewrite the answer awaiting revision with the same meaning and fix every outstanding issue. Set revisionAccepted true only if it is a complete, relevant rewrite AND every earlier and new objective error has been fixed. Acknowledgements, unrelated answers, copied fragments, or partially fixed sentences are not accepted.` : 'Set isClarification false and revisionAccepted true; this is a new answer.'} Learner's new message: ${JSON.stringify(text)}. Return JSON with isClarification, reply (a short statement in ${language.name}; when errors remain, explicitly ask for a full rewrite in English, no question), corrections (all remaining/new errors), correctedAnswer, revisionAccepted, and nextQuestion (exactly one relevant English question ONLY if the answer is error-free and any required rewrite is accepted; otherwise empty string). Keep each explanation brief and do not use markdown.`,
    schema: tutorSchema,
    maxOutputTokens: 3000,
    temperature: 0.1,
    signal: request.signal,
  });
  const reply = typeof result.reply === 'string' ? result.reply.trim() : '';
  const corrections = Array.isArray(result.corrections) ? result.corrections.map((item) => ({
    original: typeof item.original === 'string' ? item.original.trim().slice(0, 400) : '',
    suggestion: typeof item.suggestion === 'string' ? item.suggestion.trim().slice(0, 400) : '',
    explanation: typeof item.explanation === 'string' ? item.explanation.trim().slice(0, 700) : '',
  })) : null;
  const correctedAnswer = typeof result.correctedAnswer === 'string' ? result.correctedAnswer.trim() : '';
  if (!reply || reply.length > 2000) {
    throw new ApiError(502, 'The tutor did not provide an explanation. Please try sending your message again.');
  }
  if (typeof result.isClarification !== 'boolean' || typeof result.revisionAccepted !== 'boolean' || typeof result.nextQuestion !== 'string' || !corrections || correctedAnswer.length > 2000) {
    throw new ApiError(502, 'The tutor returned an incomplete answer. Please try sending your message again.');
  }
  if (result.isClarification && pendingRewrite) {
    const updated = await WritingSession.findOneAndUpdate(
      { _id: session._id, user: request.user._id, revision: session.revision },
      {
        $push: { messages: { $each: [
          { role: 'user', text },
          { role: 'assistant', text: reply, corrections: [], needsRewrite: true,
            correctedAnswer: lastTutorMessage.correctedAnswer || '', rewriteSourceText },
        ], $slice: -200 } },
        $inc: { revision: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!updated) throw new ApiError(409, 'This conversation changed. Reload it and try again.');
    response.json({ data: serializeSession(updated, true) });
    return;
  }
  if (corrections.some((item) => !item.original || !item.suggestion || !item.explanation || !text.includes(item.original))) {
    throw new ApiError(502, 'The tutor could not match its corrections to your message. Please try sending it again.');
  }
  if (corrections.length > 0 && !correctedAnswer) {
    throw new ApiError(502, 'The tutor found errors but did not provide a complete corrected answer. Please try again.');
  }
  const previousWordCount = rewriteSourceText.match(/\p{L}+(?:'\p{L}+)*/gu)?.length || 0;
  const currentWordCount = text.match(/\p{L}+(?:'\p{L}+)*/gu)?.length || 0;
  const isFullRevision = !pendingRewrite || (
    text !== rewriteSourceText.trim() &&
    currentWordCount >= Math.max(1, Math.ceil(previousWordCount * 0.7))
  );
  const needsRewrite = corrections.length > 0 || (pendingRewrite && (!result.revisionAccepted || !isFullRevision));
  const nextQuestion = result.nextQuestion.split('?')[0].replace(/[.!]+$/u, '').trim().slice(0, 250) || 'Can you tell me more about that';
  const tutorText = needsRewrite
    ? reply.replace(/\?/gu, '.').slice(0, 400)
    : `${reply.replace(/\?/gu, '.').slice(0, 400)} ${nextQuestion}?`.trim();
  const updated = await WritingSession.findOneAndUpdate(
    { _id: session._id, user: request.user._id, revision: session.revision },
    {
      $push: { messages: { $each: [
        { role: 'user', text },
        { role: 'assistant', text: tutorText, corrections, needsRewrite,
          correctedAnswer: needsRewrite ? correctedAnswer || lastTutorMessage?.correctedAnswer || '' : '',
          rewriteSourceText: needsRewrite ? rewriteSourceText || text : '' },
      ], $slice: -200 } },
      $inc: { revision: 1 },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw new ApiError(409, 'This conversation changed. Reload it and try again.');
  response.json({ data: serializeSession(updated, true) });
}
