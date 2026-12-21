import { WritingSession } from '../models/WritingSession.js';
import { serializeTextComment } from '../utils/serializers.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { getWritingTopic, WRITING_TOPICS } from '../utils/writing-topics.js';
import { getNativeLanguage } from '../utils/native-language.js';
import { answerSelectionQuestion } from '../utils/answer-selection-question.js';
import { buildDailyWritingSummary, getWritingDayBounds, isDailyWritingSummaryRequest } from '../utils/daily-writing-summary.js';
import { formatVocabularyMeaning, getVocabularyMeaningInstruction, getVocabularyMeaningSchema } from '../utils/vocabulary-meaning.js';
import { conversationHistory } from './conversation-history.js';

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
    prompt: `Help a ${language.name} learner understand the selected English in this writing tutor conversation. Selected English: ${JSON.stringify(text)}. Nearby chat context, used only to choose the correct meaning: ${JSON.stringify(context)}. Return pronunciation as a broad General American English IPA transcription of only the selected word or phrase, without surrounding slashes. ${getVocabularyMeaningInstruction(text, language.name, true)} Translate only the selected text, accurately to the conversation; do not translate or summarize surrounding messages. Include grammatical endings in IPA, such as final /s/ or /z/.`,
    schema: getVocabularyMeaningSchema(text),
    maxOutputTokens: 600,
    validateResult: (value) => Boolean(value.pronunciation?.trim() && formatVocabularyMeaning(text, value)),
    temperature: 0.2,
    signal: request.signal,
  });
  const meaning = formatVocabularyMeaning(text, result);
  if (typeof result.pronunciation !== 'string' || !result.pronunciation.trim() || !meaning) {
    throw new ApiError(502, 'The tutor could not translate this selection. Please try again.');
  }
  response.json({ data: {
    text,
    pronounce: result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ').trim(),
    meaning,
  } });
}

const tutorSchema = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    revisionAccepted: { type: 'BOOLEAN' },
    nextQuestion: { type: 'STRING' },
    correctedAnswer: { type: 'STRING' },
    isWritingSubmission: { type: 'BOOLEAN' },
    isQuestion: { type: 'BOOLEAN' },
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
  required: ['reply', 'isWritingSubmission', 'isQuestion', 'revisionAccepted', 'nextQuestion', 'corrections', 'correctedAnswer'],
};

const questionAnswerSchema = {
  type: 'OBJECT',
  properties: { reply: { type: 'STRING' } },
  required: ['reply'],
};

const STANDALONE_GREETING = /^(?:hello(?: there)?|hi(?: there)?|hey|good morning|good afternoon|good evening|xin chào|chào)(?:[\s,]+lisa)?[\s.!?…👋]*$/iu;

function serializeMessage(message) {
  return {
    id: message._id?.toString(),
    comments: (message.comments || []).map(serializeTextComment),
    role: message.role,
    text: message.text,
    corrections: message.corrections || [],
    needsRewrite: Boolean(message.needsRewrite),
    correctedAnswer: message.correctedAnswer || '',
    rewriteSourceText: message.rewriteSourceText || '',
    pendingQuestion: message.pendingQuestion || '',
    answerInEnglish: Boolean(message.answerInEnglish),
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
    messages: [{ role: 'assistant', answerInEnglish: true, text: subject
      ? `Hi! Ask me anything about ${subject}.`
      : topic.starter }],
  });
  response.status(201).json({ data: serializeSession(session, true) });
}

export async function getWritingSession(request, response) {
  const session = await WritingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Conversation could not be found.');
  response.json({ data: serializeSession(session, true) });
}

async function saveWritingTurn(session, userId, text, tutorMessage, response) {
  const updated = await WritingSession.findOneAndUpdate(
    { _id: session._id, user: userId, revision: session.revision },
    {
      $push: { messages: { $each: [{ role: 'user', text }, { role: 'assistant', ...tutorMessage }], $slice: -200 } },
      $inc: { revision: 1 },
    },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) throw new ApiError(409, 'This conversation changed. Reload it and try again.');
  response.json({ data: serializeSession(updated, true) });
}

async function answerWritingQuestion(question, correctedWording, history, signal) {
  const result = await generateGeminiJson({
    operation: 'writing_question_answer',
    prompt: `You are Lisa, a knowledgeable English conversation partner. Answer the learner's question in English only. Original question: ${JSON.stringify(question)}. Corrected wording, if applicable: ${JSON.stringify(correctedWording)}. Recent conversation for context: ${JSON.stringify(history)}. Give a substantive, clear answer to the question itself. Keep factual claims accurate and say when uncertain. Do not ask the learner any question, add a follow-up question, discuss grammar, or ask for another rewrite. Return only JSON with a nonempty reply string.`,
    schema: questionAnswerSchema,
    maxOutputTokens: 900,
    temperature: 0.3,
    signal,
  });
  const answer = result.reply.trim();
  if (!answer || answer.length > 2000) {
    throw new ApiError(502, 'The tutor could not answer your question. Please send it again.');
  }
  return answer;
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
  const conversationReply = {
    corrections: [],
    needsRewrite: pendingRewrite,
    correctedAnswer: pendingRewrite ? lastTutorMessage.correctedAnswer || '' : '',
    rewriteSourceText,
    pendingQuestion: pendingRewrite ? lastTutorMessage.pendingQuestion || '' : '',
  };
  const outstandingCorrections = pendingRewrite
    ? [...session.messages].reverse().find((message) => message.role === 'assistant' && message.needsRewrite && message.corrections?.length)?.corrections || []
    : [];
  if (isDailyWritingSummaryRequest(text)) {
    const { start, end } = getWritingDayBounds(request.body);
    const dailySessions = await WritingSession.find({
      user: request.user._id,
      'messages.createdAt': { $gte: start, $lt: end },
    }).select('topic messages').lean();
    const summary = buildDailyWritingSummary(dailySessions, { start, end }, 'en');
    return saveWritingTurn(session, request.user._id, text, { ...conversationReply, text: summary, answerInEnglish: true }, response);
  }
  if (STANDALONE_GREETING.test(text.normalize('NFC'))) {
    const greeting = pendingRewrite
      ? 'Hi! When you’re ready, send your full rewritten answer.'
      : 'Hi! Ask me anything you would like to learn about.';
    return saveWritingTurn(session, request.user._id, text, { ...conversationReply, text: greeting, answerInEnglish: true }, response);
  }
  const history = session.messages.slice(-8).map((message) => ({
    role: message.role,
    text: message.text.slice(0, 900),
    needsRewrite: Boolean(message.needsRewrite),
    ...(message.rewriteSourceText ? { rewriteSourceText: message.rewriteSourceText } : {}),
    ...(message.pendingQuestion ? { pendingQuestion: message.pendingQuestion } : {}),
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
    prompt: `You are Lisa, an English writing tutor for a ${language.name} learner. Current topic: ${topic.title}.
Recent conversation JSON: ${JSON.stringify(history)}.
Previous answer needs a rewrite: ${pendingRewrite}.
${pendingRewrite ? `Answer awaiting revision: ${JSON.stringify(rewriteSourceText)}. Correct complete answer: ${JSON.stringify(lastTutorMessage?.correctedAnswer || '')}. Outstanding corrections: ${JSON.stringify(outstandingCorrections)}.` : ''}
Learner's new message: ${JSON.stringify(text)}

First decide whether the learner submitted English writing for feedback. Set isWritingSubmission true for an English question addressed to you, an answer to a writing prompt, an attempted rewrite, or English text explicitly offered for correction. An English question is writing even when it asks for information or lacks a question mark. Set isQuestion true when that writing asks you something. Set isQuestion false for ordinary statements and exercise answers that are not questions.
Set isWritingSubmission false for standalone greetings, thanks, acknowledgments, topic choices, requests for a prompt or help in the learner's native language, and native-language questions. Set isQuestion true for a native-language information question so a separate step can answer it in English. If unclear whether English text is writing or a request about the exercise, ask the learner to clarify. Never invent English text and attribute it to the learner.

Your role is a knowledgeable, thoughtful conversation partner. Answer the learner's questions with substantive, accurate information. All ordinary replies must be in English, including replies to native-language questions, topic choices, greetings, acknowledgments, and accepted writing. Never ask the learner a question or add a follow-up question. If a factual claim is uncertain, say so. If a rewrite is pending and the learner asks about a correction, explain that correction in ${language.name} and remind them in English to rewrite the same complete sentence. Return corrections [], correctedAnswer '', revisionAccepted false, and nextQuestion ''.

For a writing submission, inspect every sentence for objective spelling, grammar, word choice, capitalization, and punctuation errors. Report EVERY distinct error and preserve valid English. Quote the exact mistaken excerpt present in the new message, give the minimal replacement, and explain it briefly in ${language.name}. Where errors overlap, group them. If errors remain, correctedAnswer must contain the learner's entire answer with every error fixed and the original meaning preserved. Otherwise use an empty string. Never grade the tutor-directed part of a message that includes a request to correct a quoted sample.
If a rewrite is pending, set revisionAccepted true only when the whole answer was rewritten with the same meaning and every outstanding and new objective error has been fixed. Incomplete rewrites and unrelated text do not satisfy the pending exercise.
Original question awaiting an answer after revision: ${JSON.stringify(conversationReply.pendingQuestion)}.
For an English question, grade the complete wording as writing. If it has errors, explain only the errors in ${language.name} and request a full rewrite. Do not answer its subject in reply or nextQuestion. If it is correct, leave reply as a short English acknowledgment because a separate step will answer the question in English. Do not put the factual answer in any field.
For other submissions, explain objective errors in corrections using ${language.name} and ask for a full rewrite in English when errors remain. When the writing is correct, acknowledge it in English without a question. Always return an empty nextQuestion. Do not invent a new exercise or prompt. Use plain text throughout.`,
    schema: tutorSchema,
    maxOutputTokens: 3000,
    temperature: 0.1,
    signal: request.signal,
  });
  const reply = typeof result.reply === 'string' ? result.reply.trim() : '';
  if (!reply || reply.length > 2000) {
    throw new ApiError(502, 'The tutor did not provide an explanation. Please try sending your message again.');
  }
  if (!result.isWritingSubmission) {
    const conversationText = result.isQuestion && !pendingRewrite
      ? await answerWritingQuestion(text, text, history, request.signal)
      : reply;
    return saveWritingTurn(session, request.user._id, text, {
      ...conversationReply, text: conversationText, answerInEnglish: !pendingRewrite,
    }, response);
  }
  const corrections = result.corrections.map((item) => ({
    original: typeof item?.original === 'string' ? item.original.trim().slice(0, 400) : '',
    suggestion: typeof item?.suggestion === 'string' ? item.suggestion.trim().slice(0, 400) : '',
    explanation: typeof item?.explanation === 'string' ? item.explanation.trim().slice(0, 700) : '',
  }));
  const correctedAnswer = result.correctedAnswer.trim();
  if (correctedAnswer.length > 2000) {
    throw new ApiError(502, 'The tutor returned an incomplete answer. Please try sending your message again.');
  }
  if (corrections.some((item) => !item.original || !item.suggestion || !item.explanation || !text.includes(item.original))) {
    throw new ApiError(502, 'The tutor could not match its corrections to your message. Please try sending it again.');
  }
  if (corrections.length > 0 && !correctedAnswer) {
    throw new ApiError(502, 'The tutor found errors but did not provide a complete corrected answer. Please try again.');
  }
  const expectedRewrite = conversationReply.correctedAnswer || rewriteSourceText;
  const previousWordCount = expectedRewrite.match(/\p{L}+(?:'\p{L}+)*/gu)?.length || 0;
  const currentWordCount = text.match(/\p{L}+(?:'\p{L}+)*/gu)?.length || 0;
  const isFullRevision = !pendingRewrite || (
    text !== rewriteSourceText.trim() &&
    currentWordCount >= Math.max(1, Math.ceil(previousWordCount * 0.7))
  );
  const needsRewrite = corrections.length > 0 || (pendingRewrite && (!result.revisionAccepted || !isFullRevision));
  const pendingQuestion = needsRewrite
    ? conversationReply.pendingQuestion || (result.isQuestion ? text : '')
    : '';
  const questionToAnswer = !needsRewrite && (conversationReply.pendingQuestion || (result.isQuestion ? text : ''));
  const answer = questionToAnswer
    ? await answerWritingQuestion(questionToAnswer, text, history, request.signal)
    : '';
  const tutorText = needsRewrite
    ? pendingQuestion ? 'Please rewrite your full question before I answer it.' : 'Please rewrite your full sentence before we continue.'
    : (answer || reply).slice(0, 2000);
  return saveWritingTurn(session, request.user._id, text, {
    text: tutorText,
    answerInEnglish: true,
    corrections,
    needsRewrite,
    correctedAnswer: needsRewrite ? correctedAnswer || lastTutorMessage?.correctedAnswer || '' : '',
    rewriteSourceText: needsRewrite ? rewriteSourceText || text : '',
    pendingQuestion,
  }, response);
}
