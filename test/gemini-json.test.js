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
  assert.equal(warnings[0][0], 'Gemini request failed');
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
  assert.equal(calls, 4);
});

test('switches models for a Gemini quota error without retrying either model', async (context) => {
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
  assert.equal(calls, 2);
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
  assert.equal(calls, 2);
});

test('uses the other model after a quota error when it is available', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  const urls = [];
  context.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return urls.length === 1
      ? { ok: false, status: 429, json: async () => ({ error: { status: 'RESOURCE_EXHAUSTED' } }) }
      : { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"meaning":"hello"}' }] } }] }) };
  });
  assert.deepEqual(await generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), { meaning: 'hello' });
  assert.match(urls[1], /gemini-3\.5-flash-lite:generateContent$/);
});

test('uses the other model after a transport failure', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    if (calls === 1) throw new Error('Connection reset');
    return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"meaning":"hello"}' }] } }] }) };
  });
  assert.deepEqual(await generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), { meaning: 'hello' });
  assert.equal(calls, 2);
});

test('uses the other model after incomplete JSON', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: calls === 1 ? '{}' : '{"meaning":"hello"}' }] } }] }) };
  });
  assert.deepEqual(await generateGeminiJson({ prompt: 'hello', schema, operation: 'vocabulary_suggestion' }), { meaning: 'hello' });
  assert.equal(calls, 2);
});

test('uses the other model when required vocabulary senses are empty', async (context) => {
  configureKey(context);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{
      text: JSON.stringify({ senses: calls === 1 ? [] : [{ partOfSpeech: 'n', meaning: 'từ' }] }),
    }] } }] }) };
  });
  const sensesSchema = { type: 'OBJECT', properties: { senses: { type: 'ARRAY' } }, required: ['senses'] };
  const result = await generateGeminiJson({
    prompt: 'word', schema: sensesSchema, operation: 'vocabulary_suggestion',
    validateResult: (value) => value.senses.length > 0,
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.senses, [{ partOfSpeech: 'n', meaning: 'từ' }]);
});
