import { SpeakingSession } from '../models/SpeakingSession.js';
import { ApiError } from '../utils/api-error.js';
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
  const turn = request.body;
  if (turn.outcome === 'live') {
    const filter = { _id: request.params.id, user: request.user._id, 'turns.eventId': { $ne: turn.eventId } };
    const update = { $push: { turns: { $each: [turn], $slice: -200 } } };
    if (turn.learnerText && turn.tutorText) update.$set = { pendingCorrection: '' };
    const saved = await SpeakingSession.findOneAndUpdate(filter, update, { returnDocument: 'after', runValidators: true });
    response.json({ data: serializeSession(saved || await findOwnedSession(request), true) });
    return;
  }
  const session = await findOwnedSession(request);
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
