import { setTimeout as delay } from 'node:timers/promises';

import { ApiError } from './api-error.js';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const DEFAULT_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function getModels() {
  const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const fallback = process.env.GEMINI_FALLBACK_MODEL === undefined
    ? DEFAULT_FALLBACK_MODEL
    : process.env.GEMINI_FALLBACK_MODEL.trim();
  return fallback && fallback !== primary ? [primary, fallback] : [primary];
}

export async function requestGeminiContent({
  body,
  stream = false,
  signal,
  timeoutMs,
  operation,
  notConfiguredMessage,
  unavailableMessage,
}) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new ApiError(503, notConfiguredMessage);

  const models = getModels();
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const requestBody = JSON.stringify(body);

  for (const [index, model] of models.entries()) {
    let response;
    try {
      response = await fetch(
        `${GEMINI_URL}${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: requestBody,
          signal: requestSignal,
        },
      );
    } catch (error) {
      console.warn('Gemini request failed', {
        operation,
        model,
        stage: 'transport',
        errorName: error?.name,
        causeCode: error?.cause?.code,
      });
      throw new ApiError(502, unavailableMessage);
    }
    if (response.ok) {
      if (index > 0) console.info('Gemini fallback succeeded', { operation, model });
      return { response, model };
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      // The HTTP status remains useful when the upstream body is not JSON.
    }
    const shouldFallback = response.status === 503 && index + 1 < models.length && !requestSignal.aborted;
    console.warn(shouldFallback ? 'Gemini model fallback' : 'Gemini request failed', {
      operation,
      model,
      stage: 'upstream',
      httpStatus: response.status,
      upstreamStatus: payload?.error?.status,
      ...(shouldFallback ? { fallbackModel: models[index + 1] } : {}),
    });
    if (!shouldFallback) {
      throw new ApiError(response.status === 429 ? 429 : 502, unavailableMessage);
    }
    try {
      await delay(750 + Math.random() * 250, undefined, { signal: requestSignal });
    } catch {
      throw new ApiError(502, unavailableMessage);
    }
  }
}
