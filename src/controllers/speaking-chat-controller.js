import { SpeakingSession } from '../models/SpeakingSession.js';
import { ApiError } from '../utils/api-error.js';
import { generateGeminiJson } from '../utils/gemini-json.js';
import { buildSpeakingInstructions, createSpeakingLiveToken } from '../utils/speaking-live.js';
import { getSpeakingTopic, SPEAKING_TOPICS } from '../utils/speaking-topics.js';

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
  },
  required: ['outcome', 'correctedSentence', 'explanationVi', 'reply'],
};

export async function assessSpeakingTurn(request, response) {
  const session = await findOwnedSession(request);
  const topic = getSpeakingTopic(session.topic);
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
    prompt: `You are a rigorous but fair English speaking tutor for a Vietnamese learner. Assess the VERBATIM speech transcript, without inventing pronunciation errors or grading things that cannot be heard from text. Topic: ${JSON.stringify(topic.title)}. Recent history: ${JSON.stringify(history)}. Corrected sentence awaiting repetition: ${JSON.stringify(pending)}. Latest learner speech: ${JSON.stringify(learnerText)}. Return JSON with outcome, correctedSentence, explanationVi, reply. If no correction is pending: mark correction for every clear grammar, tense, article, preposition, vocabulary, word-order or meaning error; correctedSentence must be the learner's complete natural English sentence, preserving their meaning; explanationVi must name the exact errors concisely in Vietnamese. For an error-free utterance, outcome pass, correctedSentence and explanationVi empty, reply a brief natural English reaction followed by ONE relevant English question. If correction is pending: a Vietnamese or English question about the correction is clarification; answer it in Vietnamese in reply and keep correctedSentence empty. If the learner attempts the sentence, accept pass only if they repeat the corrected meaning with clear, correct English; otherwise outcome correction with correctedSentence equal to the pending sentence and explanationVi identifying what still needs changing. Do not ask a new topic question in clarification or correction. For a successful repeat, reply with brief English praise and ONE relevant next question. If the transcript is too unclear to assess, use unclear. Keep reply under 220 characters, explanationVi under 350 characters, correctedSentence under 400 characters. No markdown.`,
    schema: assessmentSchema,
    maxOutputTokens: 1200,
    temperature: 0.1,
    signal: request.signal,
  });
  const outcome = result.outcome;
  const correctedSentence = pending && outcome === 'correction'
    ? pending : result.correctedSentence.trim().slice(0, 400);
  const explanationVi = result.explanationVi.trim().slice(0, 350);
  const reply = result.reply.trim().slice(0, 220);
  if (!['pass', 'correction', 'clarification', 'unclear'].includes(outcome)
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
  response.json({ data: { outcome, learnerText, correctedSentence, explanationVi, reply, spokenReply } });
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
  if (!getSpeakingTopic(request.body.topic)) throw new ApiError(400, 'Choose a speaking topic first.');
  const session = await SpeakingSession.create({ user: request.user._id, topic: request.body.topic });
  response.status(201).json({ data: serializeSession(session, true) });
}

export async function getSpeakingSession(request, response) {
  response.json({ data: serializeSession(await findOwnedSession(request), true) });
}

export async function getSpeakingToken(request, response) {
  const session = await findOwnedSession(request);
  const topic = getSpeakingTopic(session.topic);
  const credential = await createSpeakingLiveToken();
  response.set('Cache-Control', 'no-store');
  response.json({ data: {
    ...credential,
    instructions: buildSpeakingInstructions({ topic, pendingCorrection: session.pendingCorrection, recentTurns: session.turns }),
    openingLine: topic.starter,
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
