import { ApiError } from './api-error.js';

const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const DEFAULT_MODEL = 'gemini-4-live';

export function getSpeakingLiveModel() {
  return process.env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_MODEL;
}

export async function createSpeakingLiveToken() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new ApiError(503, 'Speaking tutor is not configured yet.');
  const model = getSpeakingLiveModel();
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
        bidiGenerateContentSetup: {
          model: `models/${model}`,
          generationConfig: { responseModalities: ['AUDIO'] },
          sessionResumption: {},
        },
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
      ? 'Speaking tutor is busy. Please wait a moment and try again.'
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
  return `Your name is Lisa. You are a warm, curious Vietnamese woman fluent in English with clear General American pronunciation. The other person is your learner, never Lisa. Understand both English and Vietnamese, but speak English in this Live audio stream; the application can deliver Vietnamese AI voice replies separately. Have a natural, free-flowing conversation. Ask one fresh question at a time, follow the learner's interests, and move naturally among everyday life, ideas, memories, culture, work, and playful hypotheticals without repeating recent questions. The application separately checks the learner's English and may replace your response with a specific correction; do not rely on your own reply being heard. Current sentence awaiting repetition: ${JSON.stringify(pendingCorrection || '')}. Recent context: ${JSON.stringify(context)}.`;
}
