import assert from 'node:assert/strict';
import test from 'node:test';

import { generateGeminiJson } from '../src/utils/gemini-json.js';

const schema = {
  type: 'OBJECT',
  properties: { meaning: { type: 'STRING' } },
  required: ['meaning'],
};

function configureKey(context) {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  const previousFallback = process.env.GEMINI_FALLBACK_MODEL;
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODEL = 'gemini-3.1-flash-lite';
  process.env.GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
    if (previousFallback === undefined) delete process.env.GEMINI_FALLBACK_MODEL;
    else process.env.GEMINI_FALLBACK_MODEL = previousFallback;
  });
}

test('uses the fallback model after a Gemini 503 and returns the valid response', async (context) => {
  configureKey(context);
  const warnings = [];
  context.mock.method(console, 'warn', (...args) => warnings.push(args));
  context.mock.method(console, 'info', () => {});
  const urls = [];
  const bodies = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push(url);
    bodies.push(options.body);
    if (urls.length === 1) {
      return {
        ok: false,
        status: 503,
        json: async () => ({ error: { status: 'UNAVAILABLE' } }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"meaning":"xin chào"}' }] } }],
      }),
    };
  });

  const result = await generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' });
  assert.deepEqual(result, { meaning: 'xin chào' });
  assert.match(urls[0], /gemini-3\.1-flash-lite:generateContent$/);
  assert.match(urls[1], /gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(bodies[0], bodies[1]);
  assert.equal(warnings[0][0], 'Gemini model fallback');
  assert.equal(warnings[0][1].httpStatus, 503);
});

test('returns an error when both Gemini models are unavailable', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return { ok: false, status: 503, json: async () => ({ error: { status: 'UNAVAILABLE' } }) };
  });

  await assert.rejects(generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), {
    statusCode: 502,
  });
  assert.equal(calls, 2);
});

test('does not switch models for a Gemini quota error', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED' } }) };
  });

  await assert.rejects(generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), {
    statusCode: 429,
  });
  assert.equal(calls, 1);
});

test('allows the fallback model to be disabled', async (context) => {
  configureKey(context);
  process.env.GEMINI_FALLBACK_MODEL = '';
  context.mock.method(console, 'warn', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return { ok: false, status: 503, json: async () => ({ error: { status: 'UNAVAILABLE' } }) };
  });

  await assert.rejects(generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), {
    statusCode: 502,
  });
  assert.equal(calls, 1);
});
