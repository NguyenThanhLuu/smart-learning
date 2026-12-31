import { Article } from '../models/Article.js';
import { getCompleteTranslatedArticle } from './article-ai-controller.js';
import { articleContainsNarrationText } from '../utils/article-narration-source.js';
import { detectSpeechLanguage } from '../utils/speech-language.js';
import { EDGE_VOICES, requestEdgeSpeech, resolveEdgeVoice } from '../utils/edge-speech.js';
import { WAV_MIME_TYPE } from '../utils/speech-audio.js';
import { ApiError } from '../utils/api-error.js';
import { streamGeminiSpeech } from '../utils/gemini-tts-stream.js';
import { once } from 'node:events';
import { estimateSpeechTokens, reserveTtsQuota } from '../utils/gemini-tts-quota.js';
import { geminiSpeechStyle, resolveGeminiTtsVoice } from '../utils/gemini-tts-voices.js';

const SPEECH_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const SHORT_SPEECH_ATTEMPT_MS = 7_000;
const SHORT_EDGE_ATTEMPT_MS = 5_000;
const ARTICLE_EDGE_ATTEMPT_MS = 10_000;
const ARTICLE_EDGE_MAX_ATTEMPTS = 5;
const MAX_SHORT_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_ARTICLE_AUDIO_BYTES = 12 * 1024 * 1024;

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

async function requestSpeech({ key, model, text, language, voice, signal, timeoutMs, attempt }) {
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
          annotations: [{ type: 'speech_metadata', style: geminiSpeechStyle(language) }],
        }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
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

async function generateSpeechAudio(request, { article = false } = {}) {
  const key = process.env.GEMINI_API_KEY?.trim();
  const language = request.speechLanguage || request.body.language || detectSpeechLanguage(request.body.text);
  const voice = resolveEdgeVoice(language, request.body.voice || request.user?.learningPreferences?.[language === 'vi-VN' ? 'edgeVietnameseVoice' : 'edgeEnglishVoice']);
  let quotaFailures = 0;
  if (key && article && !request.body.edgeOnly) {
    const geminiTtsVoice = resolveGeminiTtsVoice(request.body.geminiTtsVoice ?? request.user?.learningPreferences?.geminiTtsVoice);
    for (const model of getSpeechModels()) {
      if (request.signal?.aborted) break;
      if (!await reserveTtsQuota(model, estimateSpeechTokens(request.body.text))) continue;
      const result = await requestSpeech({
        key, model, text: request.body.text, language, voice: geminiTtsVoice, signal: request.signal,
        timeoutMs: SHORT_SPEECH_ATTEMPT_MS,
        attempt: 1,
      });
      if (result.audio) return { audio: result.audio, mimeType: WAV_MIME_TYPE, voice: geminiTtsVoice };
      if (result.status === 429) quotaFailures += 1;
    }
  }
  if (request.signal?.aborted) throw new ApiError(499, 'Speech request was cancelled.');
  if (article && request.body.geminiTtsVoice && !request.body.edgeOnly) {
    throw new ApiError(503, 'Your selected AI reader is temporarily unavailable. Please try again later.');
  }
  if (process.env.EDGE_TTS_ENABLED !== 'false' && EDGE_VOICES[language]) {
    for (let attempt = 1; attempt <= (article ? ARTICLE_EDGE_MAX_ATTEMPTS : 2); attempt += 1) {
      const startedAt = Date.now();
      try {
        const speech = await requestEdgeSpeech({
          text: request.body.text,
          language,
          voice,
          signal: request.signal,
          timeoutMs: article ? ARTICLE_EDGE_ATTEMPT_MS : SHORT_EDGE_ATTEMPT_MS,
          maxBytes: article ? MAX_ARTICLE_AUDIO_BYTES : MAX_SHORT_AUDIO_BYTES,
        });
        console.info('Edge speech generated', { language, voice, attempt, durationMs: Date.now() - startedAt });
        return speech;
      } catch (error) {
        if (request.signal?.aborted) throw new ApiError(499, 'Speech request was cancelled.');
        console.warn('Edge speech request failed', { language, voice, attempt, errorName: error?.name, durationMs: Date.now() - startedAt });
      }
    }
  }
  const status = article
    ? (process.env.EDGE_TTS_ENABLED === 'false' || !EDGE_VOICES[language] ? 503 : 502)
    : !key ? 503 : quotaFailures === getSpeechModels().length ? 429 : 502;
  throw new ApiError(status, 'AI speech is temporarily unavailable.');
}

async function generateSpeechForResponse(request, response, options) {
  const controller = new AbortController();
  const onClose = () => {
    if (!response.writableEnded) controller.abort();
  };
  response.on?.('close', onClose);
  const signal = request.signal
    ? AbortSignal.any([request.signal, controller.signal])
    : controller.signal;
  try {
    return await generateSpeechAudio({ ...request, signal }, options);
  } finally {
    response.off?.('close', onClose);
  }
}

export async function generateSpeech(request, response) {
  const speech = await generateSpeechForResponse(request, response);
  response.json({ data: speech });
}

export function generateShortSpeechAudio(text, voice) {
  return generateSpeechAudio({ body: { text, voice }, speechLanguage: 'en-US' });
}

async function streamArticleSpeech(request, response) {
  const controller = new AbortController();
  const close = () => { if (!response.writableEnded) controller.abort(); };
  response.on('close', close);
  const signal = request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal;
  response.setHeader('Content-Type', 'text/event-stream');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders?.();
  const send = async (event) => {
    if (signal.aborted) throw new Error('Speech request was cancelled.');
    if (!response.write('data: ' + JSON.stringify(event) + '\n\n')) await once(response, 'drain', { signal });
  };
  const heartbeat = setInterval(() => {
    if (!signal.aborted) response.write(': preparing audio\n\n');
  }, 10000);
  let completed = false;
  try {
    for await (const event of streamGeminiSpeech({
      text: request.body.text, language: request.speechLanguage, signal, fallbackOnly: request.body.fallbackOnly === true,
      geminiTtsVoice: request.body.geminiTtsVoice ?? request.user?.learningPreferences?.geminiTtsVoice,
    })) {
      await send(event);
      if (event.type === 'complete') completed = true;
    }
    if (!completed) await send({ type: 'fallback' });
  } catch (error) {
    if (!signal.aborted) await send({ type: 'error', message: 'Audio generation was interrupted. Please resume listening.',
      retryWithFallback: error.retryWithFallback === true });
  } finally {
    clearInterval(heartbeat);
    response.off('close', close);
    response.end();
  }
}

export async function generateArticleSpeech(request, response) {
  const article = await Article.findOne({ _id: request.params.id, user: request.user._id });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const selection = request.body.text.replace(/\s+/gu, ' ');
  const articleLanguage = detectSpeechLanguage(article.content);
  if (!articleContainsNarrationText(article.content, selection)) {
    throw new ApiError(400, 'The spoken text must belong to this article.');
  }
  if (request.body.cachedOnly) {
    response.status(204).end();
    return;
  }
  if (request.body.stream) {
    return streamArticleSpeech({ ...request, speechLanguage: articleLanguage }, response);
  }
  const speech = await generateSpeechForResponse({ ...request, speechLanguage: articleLanguage }, response, { article: true });
  response.json({ data: speech });
}

export async function generateTranslatedArticleSpeech(request, response) {
  const { text, language } = await getCompleteTranslatedArticle(request);
  const selection = request.body.text.replace(/\s+/gu, ' ');
  if (!text.replace(/\s+/gu, ' ').includes(selection)) {
    throw new ApiError(400, 'The spoken text must belong to the saved translation.');
  }
  if (request.body.stream) {
    return streamArticleSpeech({ ...request, speechLanguage: language.speechTag }, response);
  }
  const speech = await generateSpeechForResponse({
    ...request, speechLanguage: language.speechTag,
  }, response, { article: true });
  response.json({ data: speech });
}
