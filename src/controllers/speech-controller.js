import { setTimeout as delay } from 'node:timers/promises';

import { Article } from '../models/Article.js';
import { ApiError } from '../utils/api-error.js';

const SPEECH_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const SPEECH_DEADLINE_MS = 45_000;
const FALLBACK_RESERVE_MS = 10_000;
const MIN_ATTEMPT_MS = 5_000;
const RETRY_DELAYS_MS = [350, 700];

function getSpeechModels() {
  const primary = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-tts';
  const fallback = process.env.GEMINI_TTS_FALLBACK_MODEL === undefined
    ? 'gemini-3.8-flash-lite-tts'
    : process.env.GEMINI_TTS_FALLBACK_MODEL.trim();
  return fallback && fallback !== primary ? [primary, fallback] : [primary];
}

function getAudio(payload) {
  const audio = payload.steps?.flatMap((step) => step.type === 'model_output' ? step.content || [] : [])
    .findLast((part) => part.type === 'audio' && part.data)?.data;
  if (!audio || !Buffer.from(audio, 'base64').subarray(0, 4).equals(Buffer.from('RIFF'))) {
    throw new Error('Invalid WAV audio');
  }
  return audio;
}

async function requestSpeech({ key, model, text, signal, timeoutMs, attempt }) {
  const startedAt = Date.now();
  let upstream;
  try {
    upstream = await fetch(SPEECH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content: [{
          type: 'text',
          text,
          annotations: [{ type: 'speech_metadata', style: 'Clear General American English pronunciation, warm female voice, natural teaching pace.' }],
        }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: 'Kore' }] },
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    console.warn('AI speech request failed', { model, attempt, stage: 'transport', errorName: error?.name, durationMs: Date.now() - startedAt });
    return { retryable: true };
  }
  if (!upstream.ok) {
    console.warn('AI speech request failed', { model, attempt, stage: 'upstream', httpStatus: upstream.status, durationMs: Date.now() - startedAt });
    upstream.body?.cancel().catch(() => {});
    return { retryable: upstream.status === 408 || upstream.status === 429 || upstream.status >= 500, status: upstream.status };
  }
  try {
    return { audio: getAudio(await upstream.json()) };
  } catch {
    console.warn('AI speech request failed', { model, attempt, stage: 'audio', durationMs: Date.now() - startedAt });
    return { retryable: true };
  }
}

export async function generateSpeech(request, response) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new ApiError(503, 'AI speech is not configured.');
  const [primary, fallback] = getSpeechModels();
  const deadline = Date.now() + SPEECH_DEADLINE_MS;
  let lastStatus;
  let allowFallback = true;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (request.signal?.aborted) break;
    const remaining = deadline - Date.now();
    const timeoutMs = Math.min(30_000, remaining - (fallback ? FALLBACK_RESERVE_MS : 0));
    if (timeoutMs < MIN_ATTEMPT_MS) break;
    const result = await requestSpeech({ key, model: primary, text: request.body.text, signal: request.signal, timeoutMs, attempt });
    if (result.audio) {
      response.json({ data: { audio: result.audio, mimeType: 'audio/wav' } });
      return;
    }
    lastStatus = result.status;
    if (!result.retryable) {
      allowFallback = false;
      break;
    }
    if (result.status === 429) break;
    if (attempt < 3 && deadline - Date.now() >= FALLBACK_RESERVE_MS + MIN_ATTEMPT_MS + RETRY_DELAYS_MS[attempt - 1]) {
      try { await delay(RETRY_DELAYS_MS[attempt - 1], undefined, { signal: request.signal }); }
      catch { break; }
    }
  }

  if (fallback && allowFallback && !request.signal?.aborted) {
    const timeoutMs = deadline - Date.now();
    if (timeoutMs >= MIN_ATTEMPT_MS) {
      const result = await requestSpeech({ key, model: fallback, text: request.body.text, signal: request.signal, timeoutMs, attempt: 1 });
      if (result.audio) {
        console.info('AI speech fallback succeeded', { model: fallback });
        response.json({ data: { audio: result.audio, mimeType: 'audio/wav' } });
        return;
      }
      lastStatus = result.status || lastStatus;
    }
  }
  throw new ApiError(lastStatus === 429 ? 429 : 502, 'AI speech is temporarily unavailable.');
}

export async function generateArticleSpeech(request, response) {
  const article = await Article.findOne({ _id: request.params.id, user: request.user._id });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const source = article.content.replace(/\s+/gu, ' ');
  const selection = request.body.text.replace(/\s+/gu, ' ');
  if (!source.includes(selection)) {
    throw new ApiError(400, 'The spoken text must belong to this article.');
  }
  return generateSpeech(request, response);
}
