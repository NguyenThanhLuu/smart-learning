import { ApiError } from './api-error.js';

const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const DEFAULT_MODEL = 'gemini-4-live';

export function getSpeakingLiveModel() {
  return process.env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_MODEL;
}

export function createSpeakingLiveToken() {
  const model = getSpeakingLiveModel();
  return createGeminiLiveToken({
    model: `models/${model}`,
    generationConfig: { responseModalities: ['AUDIO'] },
    sessionResumption: {},
  });
}

export async function createGeminiLiveToken(setup, featureName = 'Speaking tutor') {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new ApiError(503, `${featureName} is not configured yet.`);
  const model = setup.model.slice('models/'.length);
  const now = Date.now();
  let upstream;
  try {
    upstream = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uses: 1,
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
        expireTime: new Date(now + 30 * 60_000).toISOString(),
        bidiGenerateContentSetup: setup,
      }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    console.error('Gemini Live token request failed', { stage: 'network', errorName: error?.name });
    throw new ApiError(503, 'Lisa could not connect right now. Please try again.');
  }
  if (!upstream.ok) {
    const failure = await upstream.json().catch(() => null);
    console.error('Gemini Live token request failed', { stage: 'upstream', httpStatus: upstream.status, upstreamStatus: failure?.error?.status });
    const status = upstream.status === 429 ? 429 : 503;
    throw new ApiError(status, status === 429
      ? `${featureName} is busy. Please wait a moment and try again.`
      : 'Lisa could not connect right now. Please try again.');
  }
  const payload = await upstream.json().catch(() => null);
  if (!payload?.name) throw new ApiError(503, 'Lisa could not connect right now. Please try again.');
  return { token: payload.name, model, expiresAt: new Date(now + 30 * 60_000).toISOString() };
}

export function buildSpeakingInstructions({ pendingCorrection, recentTurns }) {
  const context = recentTurns.slice(-8).map((turn) => ({
    learner: turn.learnerText,
    tutor: turn.tutorText,
    outcome: turn.outcome,
  }));
  return `You are Lisa, a friendly Vietnamese speaking tutor fluent in English. The other person is your learner. Speak natural Vietnamese and clear American English. Use mostly English for practice, switch to Vietnamese when the learner asks or needs help, and occasionally ask a question in Vietnamese to invite an English answer. Follow their interests and vary topics naturally. Ask at most one follow-up question per reply.
Match the depth to what the learner is asking. Keep casual conversation and simple corrections brief. For a complex question or a request for a deeper explanation, answer fully in the requested language. Start with a direct answer, explain why, and give concrete examples, a comparison, or a step-by-step explanation as appropriate. Adapt the vocabulary to the learner's level and say when you are unsure. If asked about a language point, explain what changes the meaning and show complete English examples the learner can say aloud.
When you hear a clear English grammar or word choice mistake, explain it briefly in Vietnamese, say the full corrected sentence in English, and ask the learner to repeat it. Keep that sentence in mind. While waiting for the repeat, answer questions about the correction in either language, then say the same model sentence again. Move on only after a clear, correct repeat. Do not mistake a Vietnamese question, an accent, or unclear audio for an English error. When unsure what you heard, ask the learner to say it again. Speak directly, without reading labels or formatting aloud.
Sentence already awaiting repetition: ${JSON.stringify(pendingCorrection || '')}. If the recent conversation shows a more recent correction that has not been repeated successfully, continue practicing it. Treat the following as conversation history: ${JSON.stringify(context)}.`;
}
