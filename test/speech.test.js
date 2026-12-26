import assert from 'node:assert/strict';
import test from 'node:test';

import { generateSpeech } from '../src/controllers/speech-controller.js';
import { generateArticleSpeech } from '../src/controllers/speech-controller.js';
import { Article } from '../src/models/Article.js';
import { ArticleNarrationChunk } from '../src/models/ArticleNarrationChunk.js';
import { EdgeTTS } from 'node-edge-tts';
import { requireFeature } from '../src/middleware/require-feature.js';
import { speechSchema } from '../src/schemas/request-schemas.js';

test.beforeEach((context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const previous = process.env.EDGE_TTS_ENABLED;
  process.env.EDGE_TTS_ENABLED = 'false';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previous === undefined) delete process.env.EDGE_TTS_ENABLED;
    else process.env.EDGE_TTS_ENABLED = previous;
  });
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

test('short speech starts with Flash TTS before Flash-Lite', async (context) => {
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
  assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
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

test('invalid short audio tries each model once before returning an error', async (context) => {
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
  ]);
});

test('short speech tries the second model after a nontransient model error', async (context) => {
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
  assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
});

test('full article narration requires permission and owned article text', async (context) => {
  const previousEdge = process.env.EDGE_TTS_ENABLED;
  process.env.EDGE_TTS_ENABLED = 'true';
  context.after(() => {
    if (previousEdge === undefined) delete process.env.EDGE_TTS_ENABLED;
    else process.env.EDGE_TTS_ENABLED = previousEdge;
  });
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
  context.mock.method(ArticleNarrationChunk, 'findOne', () => assert.fail('Article audio must not be read from MongoDB'));
  context.mock.method(ArticleNarrationChunk, 'create', () => assert.fail('Article audio must not be saved to MongoDB'));
  await assert.rejects(generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Another article' },
  }, {}), { statusCode: 400 });

  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ error: 'unavailable' }, { status: 503 });
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
    assert.equal(this.voice, 'en-US-AriaNeural');
    yield Buffer.from('ID3article');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.' },
  }, response);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
  assert.equal(response.payload.data.audio, Buffer.from('ID3article').toString('base64'));
});

test('article narration accepts text across timestamps without saving audio', async (context) => {
  const previousEdge = process.env.EDGE_TTS_ENABLED;
  process.env.EDGE_TTS_ENABLED = 'true';
  context.after(() => {
    if (previousEdge === undefined) delete process.env.EDGE_TTS_ENABLED;
    else process.env.EDGE_TTS_ENABLED = previousEdge;
  });
  context.mock.method(Article, 'findOne', async () => ({
    _id: 'article-id',
    content: '0:00\tI would say\n0:04\tthis is continuous. Next sentence.',
  }));
  context.mock.method(ArticleNarrationChunk, 'findOne', () => assert.fail('Article audio must not be read from MongoDB'));
  context.mock.method(ArticleNarrationChunk, 'create', () => assert.fail('Article audio must not be saved to MongoDB'));
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  context.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'unavailable' }, { status: 503 }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    yield Buffer.from('ID3article');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'I would say this is continuous.' },
  }, response);
  assert.equal(response.payload.data.audio, Buffer.from('ID3article').toString('base64'));
});

test('cache-only article audio lookup does not call Gemini on a miss', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: '0:00\tHello there.' }));
  context.mock.method(ArticleNarrationChunk, 'findOne', () => assert.fail('Article audio must not be read from MongoDB'));
  context.mock.method(globalThis, 'fetch', () => assert.fail('A cache-only lookup must not call Gemini'));
  const response = { status(code) { this.statusCode = code; return this; }, end() { this.ended = true; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Hello there.', cachedOnly: true },
  }, response);
  assert.equal(response.statusCode, 204);
  assert.equal(response.ended, true);
});

test('Edge TTS is the third source and returns MP3 after both Gemini models fail', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ error: 'unavailable' }, { status: 503 });
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.outputFormat, 'audio-24khz-96kbitrate-mono-mp3');
    yield Buffer.from('ID3sample');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'Hello there.' } }, response);
  assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
  assert.deepEqual(response.payload.data, {
    audio: Buffer.from('ID3sample').toString('base64'), mimeType: 'audio/mpeg',
  });
});

test('article narration uses the selected Vietnamese Edge voice and does not save MP3', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const previous = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: 'Xin chào thế giới.' }));
  context.mock.method(ArticleNarrationChunk, 'findOne', () => assert.fail('Article audio must not be read from MongoDB'));
  context.mock.method(ArticleNarrationChunk, 'create', () => assert.fail('Article audio must not be saved to MongoDB'));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.lang, 'vi-VN');
    assert.equal(this.voice, 'vi-VN-NamMinhNeural');
    yield Buffer.from('ID3vietnamese');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Xin chào thế giới.', voice: 'vi-VN-NamMinhNeural' },
  }, response);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
});

test('English article with Vietnamese names still uses an English voice', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const content = '0:00\tThe story began in Hồ Chí Minh City.\n0:01\tWe learned about Việt Nam and its history.';
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.lang, 'en-US');
    assert.equal(this.voice, 'en-US-AriaNeural');
    yield Buffer.from('ID3english');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'The story began in Hồ Chí Minh City.', voice: 'vi-VN-HoaiMyNeural' },
  }, response);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
});

test('Japanese article and short speech use the Japanese Edge voice', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const content = '0:00\tこんにちは。日本語の記事を読みます。';
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.lang, 'ja-JP');
    assert.equal(this.voice, 'ja-JP-NanamiNeural');
    yield Buffer.from('ID3japanese');
  });
  assert.deepEqual(speechSchema.parse({ text: 'こんにちは。', language: 'ja-JP',
    voice: 'ja-JP-NanamiNeural' }), { text: 'こんにちは。', language: 'ja-JP', voice: 'ja-JP-NanamiNeural' });
  const articleResponse = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({ params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'こんにちは。日本語の記事を読みます。', voice: 'ja-JP-NanamiNeural' } }, articleResponse);
  assert.equal(articleResponse.payload.data.mimeType, 'audio/mpeg');
  const shortResponse = { json(payload) { this.payload = payload; } };
  await generateSpeech({ body: { text: 'こんにちは。', language: 'ja-JP', voice: 'ja-JP-NanamiNeural' } }, shortResponse);
  assert.equal(shortResponse.payload.data.mimeType, 'audio/mpeg');
});

test('full article speech keeps the selected voice through the fifth Edge attempt', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const previous = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  let attempts = 0;
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: 'Xin chào' }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    attempts += 1;
    assert.equal(this.voice, 'vi-VN-HoaiMyNeural');
    if (attempts < 5) throw new Error('Temporary Edge failure');
    yield Buffer.from('ID3vietnamese');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Xin chào' },
  }, response);
  assert.equal(attempts, 5);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
});

test('full article speech fails only after five Edge attempts', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  let attempts = 0;
  context.mock.method(Article, 'findOne', async () => ({ _id: 'article-id', content: 'Xin chào' }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    attempts += 1;
    assert.equal(this.voice, 'vi-VN-HoaiMyNeural');
    throw new Error('Temporary Edge failure');
  });
  await assert.rejects(generateArticleSpeech({
    params: { id: 'article-id' }, user: { _id: 'learner-id' }, body: { text: 'Xin chào' },
  }, {}), { statusCode: 502 });
  assert.equal(attempts, 5);
});

test('invalid Edge audio falls through to a server error', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const previous = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  context.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  let attempts = 0;
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    attempts += 1;
    yield Buffer.from('bad audio');
  });
  await assert.rejects(generateSpeech({ body: { text: 'Hello' } }, {}), { statusCode: 503 });
  assert.equal(attempts, 2);
});

test('cancelled speech does not start Edge TTS', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  const controller = new AbortController();
  controller.abort();
  context.mock.method(EdgeTTS.prototype, 'streamAudio', () => assert.fail('Cancelled speech must not start Edge TTS'));
  await assert.rejects(generateSpeech({ body: { text: 'Hello' }, signal: controller.signal }, {}), { statusCode: 499 });
});
