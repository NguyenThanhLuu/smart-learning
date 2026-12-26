import assert from 'node:assert/strict';
import test from 'node:test';
import { EdgeTTS } from 'node-edge-tts';

import { Article } from '../src/models/Article.js';
import { ArticleTranslationChunk } from '../src/models/ArticleTranslationChunk.js';
import { getSavedArticleTranslation } from '../src/controllers/article-ai-controller.js';
import { saveTranslatedNarrationProgress } from '../src/controllers/article-narration-progress-controller.js';
import { generateTranslatedArticleSpeech } from '../src/controllers/speech-controller.js';
import { resetLocalTtsQuota } from '../src/utils/gemini-tts-quota.js';

test.beforeEach((context) => {
  resetLocalTtsQuota();
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  context.after(() => {
    if (key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = key;
  });
});

test('translation listening position is saved separately and returned with the completed translation', async (context) => {
  const article = {
    title: 'History', content: 'Singapore became independent.',
    narrationProgress: { text: 'Singapore became independent.' },
    async save() {},
  };
  context.mock.method(Article, 'findOne', async () => article);
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: 'Singapore trở thành độc lập.' }]);
  const request = {
    params: { id: 'article-1' }, user: { _id: 'user-1', role: 'admin' },
    body: { queueIndex: 0, text: 'Singapore trở thành độc lập.', offsetSeconds: 2.5, segmentIndex: 0 },
  };
  const response = { json(payload) { this.payload = payload; } };

  await saveTranslatedNarrationProgress(request, response);
  assert.equal(article.translatedNarrationProgress.offsetSeconds, 2.5);
  assert.equal(article.narrationProgress.text, 'Singapore became independent.');
  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.narrationProgress.offsetSeconds, 2.5);
  assert.equal(response.payload.data.text, 'Singapore trở thành độc lập.');
  await assert.rejects(
    generateTranslatedArticleSpeech({ ...request, body: { text: 'Unrelated text' } }, response),
    { statusCode: 400 },
  );
});

test('completed native-language translation tries both Gemini models before its selected Edge voice', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async () => ({ title: 'History', content: 'Singapore became independent.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: 'Singapur se independizó.' }]);
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    models.push(body.model);
    assert.match(body.input[0].content[0].annotations[0].style, /es-ES/);
    return Response.json({ error: 'unavailable' }, { status: 503 });
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.deepEqual(models, ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
    assert.equal(this.lang, 'es-ES');
    assert.equal(this.voice, 'es-ES-ElviraNeural');
    yield Buffer.from('ID3spanish');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateTranslatedArticleSpeech({
    params: { id: 'article-1' }, user: { _id: 'user-1', role: 'admin' },
    headers: { 'x-native-language': 'es' }, body: { text: 'Singapur se independizó.' },
  }, response);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
});

test('Vietnamese translation keeps the selected female voice through five Edge attempts', async (context) => {
  process.env.EDGE_TTS_ENABLED = 'true';
  context.mock.method(Article, 'findOne', async () => ({ title: 'History', content: 'Singapore became independent.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async () => [
    { cursor: 0, text: 'Singapore trở thành độc lập.' },
  ]);
  let attempts = 0;
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    attempts += 1;
    assert.equal(this.lang, 'vi-VN');
    assert.equal(this.voice, 'vi-VN-HoaiMyNeural');
    if (attempts < 5) throw new Error('Temporary Edge failure');
    yield Buffer.from('ID3vietnamese');
  });
  const response = { json(payload) { this.payload = payload; } };
  await generateTranslatedArticleSpeech({
    params: { id: 'article-1' }, user: { _id: 'user-1', role: 'admin' },
    body: { text: 'Singapore trở thành độc lập.', voice: 'vi-VN-HoaiMyNeural' },
  }, response);
  assert.equal(attempts, 5);
  assert.equal(response.payload.data.mimeType, 'audio/mpeg');
});
