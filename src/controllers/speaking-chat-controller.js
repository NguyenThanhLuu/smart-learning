import { SpeakingSession } from '../models/SpeakingSession.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { buildSpeakingInstructions, createSpeakingLiveToken } from '../utils/speaking-live.js';
import { FREE_CHAT_TOPIC, getSpeakingTopic, SPEAKING_TOPICS } from '../utils/speaking-topics.js';

const OPENING_QUESTIONS = [
  'What made today interesting for you?',
  'What is a small thing you have enjoyed recently?',
  'If you had a free afternoon tomorrow, how would you spend it?',
  'What is something you have changed your mind about lately?',
  'What place near you would you like to show a visitor?',
  'What is a skill you would love to learn this year?',
  'What is a funny or surprising thing that happened this week?',
  'If you could ask your future self one question, what would it be?',
];

function serializeSession(session, includeTurns = false) {
  return {
    id: session._id.toString(),
    topic: session.topic,
    pendingCorrection: session.pendingCorrection || '',
    updatedAt: session.updatedAt,
    ...(includeTurns ? { turns: session.turns.map((turn) => ({
      eventId: turn.eventId,
      learnerText: turn.learnerText,
      tutorText: turn.tutorText,
      outcome: turn.outcome,
      correctedSentence: turn.correctedSentence,
      explanationVi: turn.explanationVi,
      createdAt: turn.createdAt,
    })) } : {}),
  };
}

async function findOwnedSession(request) {
  const session = await SpeakingSession.findOne({ _id: request.params.id, user: request.user._id });
  if (!session) throw new ApiError(404, 'Speaking conversation could not be found.');
  return session;
}

const assessmentSchema = {
  type: 'OBJECT',
  properties: {
    outcome: { type: 'STRING', enum: ['pass', 'correction', 'clarification', 'unclear'] },
    correctedSentence: { type: 'STRING' },
    explanationVi: { type: 'STRING' },
    reply: { type: 'STRING' },
    replyLanguage: { type: 'STRING', enum: ['en-US', 'vi-VN'] },
  },
  required: ['outcome', 'correctedSentence', 'explanationVi', 'reply', 'replyLanguage'],
};

export async function assessSpeakingTurn(request, response) {
  const session = await findOwnedSession(request);
  const learnerText = request.body.learnerText;
  const pending = session.pendingCorrection || '';
  const history = session.turns.slice(-6).map((turn) => ({
    learner: turn.learnerText.slice(0, 300),
    tutor: turn.tutorText.slice(0, 300),
    outcome: turn.outcome,
  }));
  const result = await generateGeminiJson({
    operation: 'speaking_tutor_assessment',
    invalidResponseMessage: 'Lisa could not check that sentence. Please say it again.',
    prompt: `You are Lisa, a fluent Vietnamese-English woman and a rigorous but warm English speaking tutor. The other person is your learner, never Lisa. Assess this VERBATIM speech transcript without inventing pronunciation errors from text. Recent conversation: ${JSON.stringify(history)}. Corrected English sentence awaiting repetition: ${JSON.stringify(pending)}. Latest learner speech: ${JSON.stringify(learnerText)}. Return JSON with outcome, correctedSentence, explanationVi, reply, replyLanguage. If no correction is pending: correct every clear English grammar, tense, article, preposition, vocabulary, word-order or meaning error. correctedSentence is the learner's complete natural English sentence preserving meaning; explanationVi identifies each clear error briefly in Vietnamese. A Vietnamese question or comment is not an English mistake: answer naturally and invite English practice. For a correct English sentence or a Vietnamese question, outcome pass; correctedSentence and explanationVi empty. reply is a short, friendly reaction plus ONE fresh question. Choose replyLanguage en-US for mostly English replies or vi-VN for occasional Vietnamese replies, especially when answering a Vietnamese question. The reply may switch between Vietnamese and English in separate complete sentences; replyLanguage names the first sentence language so each sentence can be spoken with the right AI voice. Vary questions naturally across everyday life, memories, ideas, culture, work, and imaginative situations; follow the learner's interests, avoid repeating recent questions, and do not force a fixed topic. If correction is pending: a Vietnamese or English question is clarification; answer it in the learner's language, keep the same sentence pending and correctedSentence empty. If the learner attempts the sentence, accept pass only when its meaning and English are correct; otherwise outcome correction with correctedSentence equal to the pending sentence and explanationVi naming what remains wrong. In clarification or correction, do not ask a new conversation question. After a successful repeat, praise briefly and ask one varied relevant question in English or Vietnamese. If audio transcript is too unclear to assess, outcome unclear. Keep reply under 220 characters, explanationVi under 350 characters, correctedSentence under 400 characters. No markdown.`,
    schema: assessmentSchema,
    maxOutputTokens: 1200,
    temperature: 0.25,
    signal: request.signal,
  });
  const outcome = result.outcome;
  const correctedSentence = pending && outcome === 'correction'
    ? pending : result.correctedSentence.trim().slice(0, 400);
  const explanationVi = result.explanationVi.trim().slice(0, 350);
  const reply = result.reply.trim().slice(0, 220);
  const replyLanguage = result.replyLanguage;
  if (!['pass', 'correction', 'clarification', 'unclear'].includes(outcome)
    || !['en-US', 'vi-VN'].includes(replyLanguage)
    || (outcome === 'correction' && (!correctedSentence || !explanationVi))
    || (outcome === 'clarification' && !pending)
    || (['pass', 'clarification'].includes(outcome) && !reply)) {
    throw new ApiError(502, 'Lisa could not check that sentence. Please say it again.');
  }
  const spokenReply = outcome === 'correction'
    ? `${explanationVi} ${correctedSentence} Please repeat that sentence.`
    : outcome === 'clarification'
      ? `${reply} ${pending} Please repeat it in English.`
      : outcome === 'unclear'
        ? 'I could not hear you clearly. Please say that again.'
        : reply;
  response.json({ data: { outcome, learnerText, correctedSentence, explanationVi, reply, replyLanguage, spokenReply } });
}

export function listSpeakingTopics(_request, response) {
  response.json({ data: SPEAKING_TOPICS });
}

export async function listSpeakingSessions(request, response) {
  const sessions = await SpeakingSession.find({ user: request.user._id })
    .sort({ updatedAt: -1 }).limit(30).select('_id topic pendingCorrection updatedAt').lean();
  response.json({ data: sessions.map((session) => serializeSession(session)) });
}

export async function createSpeakingSession(request, response) {
  const topic = request.body.topic || FREE_CHAT_TOPIC;
  if (!getSpeakingTopic(topic)) throw new ApiError(400, 'This speaking conversation is unavailable.');
  const session = await SpeakingSession.create({ user: request.user._id, topic });
  response.status(201).json({ data: serializeSession(session, true) });
}

export async function getSpeakingSession(request, response) {
  response.json({ data: serializeSession(await findOwnedSession(request), true) });
}

export async function getSpeakingToken(request, response) {
  const session = await findOwnedSession(request);
  const credential = await createSpeakingLiveToken();
  response.set('Cache-Control', 'no-store');
  response.json({ data: {
    ...credential,
    instructions: buildSpeakingInstructions({ pendingCorrection: session.pendingCorrection, recentTurns: session.turns }),
    openingLine: OPENING_QUESTIONS[Math.floor(Math.random() * OPENING_QUESTIONS.length)],
  } });
}

export async function saveSpeakingTurn(request, response) {
  const session = await findOwnedSession(request);
  const turn = request.body;
  if (session.turns.some((item) => item.eventId === turn.eventId)) {
    response.json({ data: serializeSession(session, true) });
    return;
  }
  if (turn.outcome === 'greeting' && (turn.learnerText || session.turns.length > 0)) {
    throw new ApiError(400, 'The greeting is already complete.');
  }
  if (!['greeting', 'unclear'].includes(turn.outcome) && !turn.learnerText) {
    throw new ApiError(400, 'The learner speech transcript is missing.');
  }
  if (turn.outcome === 'correction' && (!turn.correctedSentence || !turn.explanationVi)) {
    throw new ApiError(400, 'The speaking correction is incomplete.');
  }
  if (turn.outcome === 'clarification' && !session.pendingCorrection) {
    throw new ApiError(400, 'There is no correction to clarify.');
  }
  if (turn.outcome === 'correction' && !session.pendingCorrection) {
    session.pendingCorrection = turn.correctedSentence;
  } else if (turn.outcome === 'pass' && session.pendingCorrection) {
    session.pendingCorrection = '';
  }
  session.turns.push(turn);
  if (session.turns.length > 200) session.turns.splice(0, session.turns.length - 200);
  await session.save();
  response.json({ data: serializeSession(session, true) });
}
