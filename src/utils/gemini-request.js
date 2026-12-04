import { setTimeout as delay } from 'node:timers/promises';

import { ApiError } from './api-error.js';
import { orderGeminiTextModels, temporarilyAvoidGeminiTextModel } from './gemini-text-routing.js';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const DEFAULT_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const QUOTA_COOLDOWN_MS = 60_000;
const ERROR_COOLDOWN_MS = 10_000;
const RETRY_DELAY_MS = 250;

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
  invalidResponseMessage = unavailableMessage,
  parseResponse,
}) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new ApiError(503, notConfiguredMessage);

  const models = await orderGeminiTextModels(getModels());
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const requestBody = JSON.stringify(body);
  const quotaBlocked = new Set();
  const invalidModels = new Set();
  let invalidError;
  let attempts = 0;

  for (let round = 1; round <= 2; round += 1) {
    if (quotaBlocked.size + invalidModels.size === models.length || requestSignal.aborted) break;
    if (round > 1) {
      try { await delay(RETRY_DELAY_MS, undefined, { signal: requestSignal }); }
      catch { break; }
    }
    for (const model of models) {
      if (requestSignal.aborted || quotaBlocked.has(model) || invalidModels.has(model)) continue;
      let response;
      try {
        attempts += 1;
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
          operation, model, stage: 'transport', errorName: error?.name, causeCode: error?.cause?.code,
        });
        if (requestSignal.aborted) break;
        await temporarilyAvoidGeminiTextModel(model, ERROR_COOLDOWN_MS);
        continue;
      }
      if (response.ok) {
        if (stream && !response.body) {
          invalidError = new ApiError(502, invalidResponseMessage);
          invalidModels.add(model);
          continue;
        }
        if (parseResponse) {
          try {
            const result = await parseResponse(response, model);
            if (attempts > 1) console.info('Gemini fallback succeeded', { operation, model });
            return { result, model };
          } catch (error) {
            if (requestSignal.aborted) break;
            invalidError = error instanceof ApiError ? error : new ApiError(502, invalidResponseMessage);
            invalidModels.add(model);
            console.warn('Gemini response could not be used', { operation, model, errorName: error?.name });
            continue;
          }
        }
        if (attempts > 1) console.info('Gemini fallback succeeded', { operation, model });
        return { response, model };
      }

      let payload;
      try { payload = await response.json(); } catch { /* The HTTP status is still useful. */ }
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      console.warn('Gemini request failed', {
        operation, model, stage: 'upstream', httpStatus: response.status, upstreamStatus: payload?.error?.status,
      });
      if (!retryable) throw new ApiError(502, unavailableMessage);
      if (response.status === 429) quotaBlocked.add(model);
      await temporarilyAvoidGeminiTextModel(model, response.status === 429 ? QUOTA_COOLDOWN_MS : ERROR_COOLDOWN_MS);
    }
  }
  if (invalidError && invalidModels.size === models.length) throw invalidError;
  throw new ApiError(quotaBlocked.size === models.length ? 429 : 502, unavailableMessage);
}
