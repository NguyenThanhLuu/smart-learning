import assert from 'node:assert/strict';
import test from 'node:test';

import { generateSpeech } from '../src/controllers/speech-controller.js';
import { generateArticleSpeech } from '../src/controllers/speech-controller.js';
import { Article } from '../src/models/Article.js';
import { ArticleNarrationChunk } from '../src/models/ArticleNarrationChunk.js';
import { SpeechRoutingState } from '../src/models/SpeechRoutingState.js';
import { requireFeature } from '../src/middleware/require-feature.js';
import { speechSchema } from '../src/schemas/request-schemas.js';

test.beforeEach((context) => {
  context.mock.method(SpeechRoutingState, 'findOneAndUpdate', async () => ({ sequence: 1 }));
  context.mock.method(SpeechRoutingState, 'updateOne', async () => ({}));
});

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

test('asks the TTS model for native Vietnamese pronunciation', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.input[0].content[0].annotations[0].style, /native Vietnamese/u);
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Xin chào, tôi đang đọc tiếng Việt.' } }, response);
  assert.equal(response.payload.data.audio, audio);
});

test('speaking tutor can set the AI voice language for a bilingual reply', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.input[0].content[0].annotations[0].style, /native Vietnamese/u);
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  const body = speechSchema.parse({ text: 'Hello Lisa.', language: 'vi-VN' });
  await generateSpeech({ body }, response);
  assert.equal(response.payload.data.audio, audio);
});

test('switches to the other speech model immediately after a temporary failure', async (context) => {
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
      ? Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 })
      : Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello world.' } }, response);
  assert.deepEqual(models, [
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

test('a request routed to Flash-Lite still uses Flash TTS when needed', async (context) => {
  SpeechRoutingState.findOneAndUpdate.mock.mockImplementation(async () => ({ sequence: 3 }));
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
      ? Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 })
      : Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello world.' } }, response);
  assert.deepEqual(models, ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']);
  assert.equal(response.payload.data.audio, audio);
});

test('two exhausted TTS models return a quota response without retrying either', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
  });
  await assert.rejects(generateSpeech({ body: { text: 'Hello world.' } }, {}), { statusCode: 429 });
  assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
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
    'gemini-3.8-flash-lite-tts',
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
    return { _id: 'article-id', content: '0:00\tHello there.\n0:04\tHow are you?' };
  });
  context.mock.method(ArticleNarrationChunk, 'findOne', async () => null);
  let savedChunk;
  context.mock.method(ArticleNarrationChunk, 'create', async (chunk) => { savedChunk = chunk; });
  context.mock.method(ArticleNarrationChunk, 'find', () => ({
    sort: () => ({ select: () => ({ lean: async () => [] }) }),
  }));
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
  assert.equal(savedChunk.article, 'article-id');
  assert.equal(savedChunk.user, 'learner-id');
  assert.equal(savedChunk.byteLength, Buffer.from(audio, 'base64').length);
});

test('saved article audio plays again without calling Gemini', async (context) => {
  const audio = Buffer.from('RIFFsample');
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: '0:00\tHello there.' }));
  let cacheFilter;
  context.mock.method(ArticleNarrationChunk, 'findOne', async (filter) => {
    cacheFilter = filter;
    return { audio };
  });
  context.mock.method(globalThis, 'fetch', () => assert.fail('Saved audio must not call Gemini'));
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.' },
  }, response);
  assert.equal(cacheFilter.article, 'article-id');
  assert.equal(cacheFilter.user, 'learner-id');
  assert.equal(response.payload.data.audio, audio.toString('base64'));
});

test('cached narration can span a sentence split by timeline timestamps', async (context) => {
  const audio = Buffer.from('RIFFsample');
  context.mock.method(Article, 'findOne', async () => ({
    _id: 'article-id',
    content: '0:00\tI would say\n0:04\tthis is continuous. Next sentence.',
  }));
  context.mock.method(ArticleNarrationChunk, 'findOne', async () => ({ audio }));
  context.mock.method(globalThis, 'fetch', () => assert.fail('Saved audio must not call Gemini'));
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'I would say this is continuous.', cachedOnly: true },
  }, response);
  assert.equal(response.payload.data.audio, audio.toString('base64'));
});

test('cache-only article audio lookup does not call Gemini on a miss', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: '0:00\tHello there.' }));
  context.mock.method(ArticleNarrationChunk, 'findOne', async () => null);
  context.mock.method(globalThis, 'fetch', () => assert.fail('A cache-only lookup must not call Gemini'));
  const response = { status(code) { this.statusCode = code; return this; }, end() { this.ended = true; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.', cachedOnly: true },
  }, response);
  assert.equal(response.statusCode, 204);
  assert.equal(response.ended, true);
});

test('audio cache removes the oldest chunks when its storage budget is exceeded', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const audio = Buffer.from('RIFFsample').toString('base64');
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: 'Hello there.' }));
  context.mock.method(ArticleNarrationChunk, 'findOne', async () => null);
  context.mock.method(ArticleNarrationChunk, 'create', async () => {});
  context.mock.method(ArticleNarrationChunk, 'find', () => ({
    sort: () => ({ select: () => ({ lean: async () => [
      { _id: 'newer', byteLength: 350 * 1024 * 1024 },
      { _id: 'older', byteLength: 60 * 1024 * 1024 },
    ] }) }),
  }));
  let deleted;
  context.mock.method(ArticleNarrationChunk, 'deleteMany', async (filter) => { deleted = filter; });
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio }] }],
  }));
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.' },
  }, response);
  assert.deepEqual(deleted, { _id: { $in: ['older'] } });
  assert.equal(response.payload.data.audio, audio);
});
