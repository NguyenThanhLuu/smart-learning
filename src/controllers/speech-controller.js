import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';

import { Article } from '../models/Article.js';
import { ArticleNarrationChunk } from '../models/ArticleNarrationChunk.js';
import { articleContainsNarrationText } from '../utils/article-narration-source.js';
import { detectSpeechLanguage } from '../utils/speech-language.js';
import { orderSpeechModels, temporarilyAvoidSpeechModel } from '../utils/speech-routing.js';
import { ApiError } from '../utils/api-error.js';

const SPEECH_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const SPEECH_DEADLINE_MS = 45_000;
const SHORT_SPEECH_ATTEMPT_MS = 7_000;
const MIN_ATTEMPT_MS = 5_000;
const MAX_ATTEMPT_MS = 12_000;
const RETRY_DELAY_MS = 350;
const QUOTA_COOLDOWN_MS = 60_000;
const ERROR_COOLDOWN_MS = 10_000;
const MAX_CACHED_AUDIO_BYTES = 400 * 1024 * 1024;
const MAX_CACHED_CHUNK_BYTES = 12 * 1024 * 1024;

function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}

async function pruneArticleNarrationCache() {
  const chunks = await ArticleNarrationChunk.find()
    .sort({ createdAt: -1 })
    .select('_id byteLength')
    .lean();
  let total = 0;
  const expiredIds = [];
  for (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > MAX_CACHED_AUDIO_BYTES) expiredIds.push(chunk._id);
  }
  if (expiredIds.length) {
    await ArticleNarrationChunk.deleteMany({ _id: { $in: expiredIds } });
  }
}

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

async function requestSpeech({ key, model, text, language, signal, timeoutMs, attempt }) {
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
          annotations: [{ type: 'speech_metadata', style: language === 'vi-VN'
            ? 'Read in natural native Vietnamese with clear Vietnamese tones, warm female voice, and natural pacing.'
            : 'Clear General American English pronunciation, warm female voice, natural teaching pace.' }],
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

async function generateSpeechAudio(request, { quickFallback = false } = {}) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new ApiError(503, 'AI speech is not configured.');
  const models = quickFallback ? getSpeechModels() : await orderSpeechModels(getSpeechModels());
  const language = request.speechLanguage || request.body.language || detectSpeechLanguage(request.body.text);
  const deadline = quickFallback ? Number.POSITIVE_INFINITY : Date.now() + SPEECH_DEADLINE_MS;
  const quotaBlocked = new Set();

  const maxRounds = quickFallback ? 1 : models.length === 1 ? 3 : 2;
  for (let round = 1; round <= maxRounds; round += 1) {
    if (quotaBlocked.size === models.length) break;
    if (round > 1) {
      try { await delay(RETRY_DELAY_MS, undefined, { signal: request.signal }); }
      catch { break; }
    }
    for (const model of models) {
      if (request.signal?.aborted || quotaBlocked.has(model)) continue;
      const timeoutMs = Math.min(quickFallback ? SHORT_SPEECH_ATTEMPT_MS : MAX_ATTEMPT_MS, deadline - Date.now());
      if (timeoutMs < MIN_ATTEMPT_MS) break;
      const result = await requestSpeech({ key, model, text: request.body.text, language, signal: request.signal, timeoutMs, attempt: round });
      if (result.audio) return result.audio;
      if (request.signal?.aborted) break;
      if (!result.retryable && !quickFallback) {
        throw new ApiError(502, 'AI speech is temporarily unavailable.');
      }
      if (result.status === 429) quotaBlocked.add(model);
      if (!quickFallback) {
        await temporarilyAvoidSpeechModel(model, result.status === 429 ? QUOTA_COOLDOWN_MS : ERROR_COOLDOWN_MS);
      }
    }
  }
  throw new ApiError(quotaBlocked.size === models.length ? 429 : 502, 'AI speech is temporarily unavailable.');
}

export async function generateSpeech(request, response) {
  const audio = await generateSpeechAudio(request, { quickFallback: true });
  response.json({ data: { audio, mimeType: 'audio/wav' } });
}

export function generateShortSpeechAudio(text) {
  return generateSpeechAudio({ body: { text }, speechLanguage: 'en-US' }, { quickFallback: true });
}

export async function generateArticleSpeech(request, response) {
  const article = await Article.findOne({ _id: request.params.id, user: request.user._id });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const selection = request.body.text.replace(/\s+/gu, ' ');
  const articleLanguage = detectSpeechLanguage(article.content);
  if (!articleContainsNarrationText(article.content, selection)) {
    throw new ApiError(400, 'The spoken text must belong to this article.');
  }
  const cacheFilter = {
    article: article._id,
    user: request.user._id,
    sourceHash: hashText(article.content),
    textHash: hashText(articleLanguage === 'vi-VN' ? `vi-VN:${selection}` : selection),
  };
  try {
    const cached = await ArticleNarrationChunk.findOne(cacheFilter);
    if (cached?.audio?.length) {
      const cachedAudio = Buffer.from(cached.audio);
      if (cachedAudio.subarray(0, 4).equals(Buffer.from('RIFF'))) {
        response.json({ data: { audio: cachedAudio.toString('base64'), mimeType: 'audio/wav' } });
        return;
      }
      await ArticleNarrationChunk.deleteOne({ _id: cached._id });
    }
  } catch (error) {
    console.warn('Saved article audio could not be loaded', { articleId: request.params.id, errorName: error?.name });
  }
  if (request.body.cachedOnly) {
    response.status(204).end();
    return;
  }

  const audio = await generateSpeechAudio({ ...request, speechLanguage: articleLanguage });
  const audioBuffer = Buffer.from(audio, 'base64');
  if (audioBuffer.length <= MAX_CACHED_CHUNK_BYTES) {
    try {
      await ArticleNarrationChunk.create({ ...cacheFilter, audio: audioBuffer, byteLength: audioBuffer.length });
      await pruneArticleNarrationCache();
    } catch (error) {
      if (error?.code !== 11000) {
        console.warn('Article audio could not be saved', { articleId: request.params.id, errorName: error?.name });
      }
    }
  }
  response.json({ data: { audio, mimeType: 'audio/wav' } });
}
