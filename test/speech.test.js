import assert from 'node:assert/strict';
import test from 'node:test';

import { generateSpeech } from '../src/controllers/speech-controller.js';
import { generateArticleSpeech } from '../src/controllers/speech-controller.js';
import { Article } from '../src/models/Article.js';
import { requireFeature } from '../src/middleware/require-feature.js';

test('requests a single female voice and returns reusable WAV audio', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.headers['x-goog-api-key'], 'test-key');
    const body = JSON.parse(options.body);
    assert.equal(body.input[0].content[0].text, 'Hello world.');
    assert.equal(body.generation_config.speech_config[0].voice, 'Kore');
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello world.' } }, response);
  assert.deepEqual(response.payload.data, { audio, mimeType: 'audio/wav' });
});

test('retries the primary speech model twice before using a fallback', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return models.length <= 3
      ? Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 })
      : Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello world.' } }, response);
  assert.deepEqual(models, [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
  ]);
  assert.equal(response.payload.data.audio, audio);
});

test('quota errors skip primary retries and try the TTS fallback', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return models.length === 1
      ? Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })
      : Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello world.' } }, response);
  assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
  assert.equal(response.payload.data.audio, audio);
});

test('invalid audio is retried and both models failing returns one API error', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'invalid' }] }] });
  });
  await assert.rejects(generateSpeech({ body: { text: 'Hello world.' } }, {}), { statusCode: 502 });
  assert.deepEqual(models, [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
  ]);
});

test('does not retry or switch models after a nontransient speech error', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 });
  });
  await assert.rejects(generateSpeech({ body: { text: 'Hello world.' } }, {}), { statusCode: 502 });
  assert.deepEqual(models, ['gemini-3.8-flash-tts']);
});

test('full article narration requires permission and owned article text', async (context) => {
  let denied;
  requireFeature('articleReadAloud')({ user: { role: 'user', permissions: {} } }, {}, (error) => { denied = error; });
  assert.equal(denied.statusCode, 403);
  let allowed;
  requireFeature('articleReadAloud')({ user: { role: 'user', permissions: { articleReadAloud: true } } }, {}, (error) => { allowed = error || 'allowed'; });
  assert.equal(allowed, 'allowed');

  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'learner-id' });
    return { content: '0:00\tHello there.\n0:04\tHow are you?' };
  });
  await assert.rejects(generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Another article' },
  }, {}), { statusCode: 400 });

  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }],
  }));
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.' },
  }, response);
  assert.equal(response.payload.data.mimeType, 'audio/wav');
});
