import assert from 'node:assert/strict';
import test from 'node:test';

import { getSavedArticleTranslation, translateArticleChunk } from '../src/controllers/article-ai-controller.js';
import { deleteArticle } from '../src/controllers/article-controller.js';
import { Article } from '../src/models/Article.js';
import { ArticleNarrationChunk } from '../src/models/ArticleNarrationChunk.js';
import { ArticleTranslationChunk } from '../src/models/ArticleTranslationChunk.js';
import { getPlainArticleText, getTranslationChunks } from '../src/utils/article-translation.js';

test('removes transcript markers while keeping spoken clock times', () => {
  const content = '0:00\tHello there.\n0:04\tWe meet at 7:30 a.m.\n0:08 8 seconds >> See you.';
  assert.equal(getPlainArticleText(content), 'Hello there. We meet at 7:30 a.m. See you.');
});

test('splits a long article without losing text or sentence order', () => {
  const content = '0:00\t' + 'One sentence. '.repeat(1000);
  const plainText = getPlainArticleText(content);
  const chunks = getTranslationChunks(content);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 6000));
  assert.equal(chunks.join(' '), plainText);
});

test('translates an owned article without sending timestamps to Gemini', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  let tokenLog;
  context.mock.method(console, 'info', (...args) => { tokenLog = args; });
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'user-id' });
    return { content: '0:00\tHello there.\n0:04\tHow are you?' };
  });
  let savedPart;
  context.mock.method(ArticleTranslationChunk, 'findOne', async () => savedPart);
  context.mock.method(ArticleTranslationChunk, 'find', async () => savedPart ? [savedPart] : []);
  context.mock.method(ArticleTranslationChunk, 'create', async (part) => {
    savedPart = part;
    return part;
  });
  let aiCalls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    aiCalls += 1;
    const body = JSON.parse(options.body);
    const prompt = body.contents[0].parts[0].text;
    assert.match(prompt, /Hello there\. How are you\?/u);
    assert.doesNotMatch(prompt, /0:00|0:04/u);
    assert.equal(body.generationConfig.responseMimeType, undefined);
    return Response.json({
      candidates: [{ content: { parts: [{ text: '0:00 Xin chào. Bạn khỏe không?' }] } }],
      usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 105 },
    });
  });
  const response = { json(payload) { this.payload = payload; } };
  await translateArticleChunk({
    params: { id: 'article-id' },
    user: { _id: 'user-id', role: 'admin' },
    body: { cursor: 0 },
  }, response);
  assert.deepEqual(response.payload.data, {
    text: 'Xin chào. Bạn khỏe không?',
    nextCursor: null,
    totalChunks: 1,
  });
  assert.equal(savedPart.cursor, 0);
  assert.equal(savedPart.sourceHash.length, 64);
  const savedResponse = { json(payload) { this.payload = payload; } };
  await getSavedArticleTranslation({ params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } }, savedResponse);
  const { narrationProgress, readingProgress, ...savedData } = savedResponse.payload.data;
  assert.equal(narrationProgress, null);
  assert.equal(readingProgress, null);
  assert.deepEqual(savedData, {
    text: 'Xin chào. Bạn khỏe không?',
    nextCursor: null,
    totalChunks: 1,
  });
  const repeatResponse = { json(payload) { this.payload = payload; } };
  await translateArticleChunk({
    params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' }, body: { cursor: 0 },
  }, repeatResponse);
  assert.deepEqual(repeatResponse.payload.data, response.payload.data);
  assert.equal(aiCalls, 1);
  assert.equal(tokenLog?.[0], 'Gemini token usage');
  assert.deepEqual({
    operation: tokenLog?.[1]?.operation,
    inputTokens: tokenLog?.[1]?.inputTokens,
    outputTokens: tokenLog?.[1]?.outputTokens,
    thinkingTokens: tokenLog?.[1]?.thinkingTokens,
    totalTokens: tokenLog?.[1]?.totalTokens,
  }, { operation: 'full_article', inputTokens: 80, outputTokens: 20, thinkingTokens: 5, totalTokens: 105 });
  assert.doesNotMatch(JSON.stringify(tokenLog), /test-key|Hello there/u);
});

test('tries the other text model when a full-article translation is incomplete', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async () => ({ content: '0:00\tHello there.' }));
  context.mock.method(ArticleTranslationChunk, 'findOne', async () => null);
  context.mock.method(ArticleTranslationChunk, 'create', async (part) => part);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  const models = [];
  context.mock.method(globalThis, 'fetch', async (url) => {
    models.push(url);
    return Response.json({ candidates: [{
      finishReason: models.length === 1 ? 'MAX_TOKENS' : 'STOP',
      content: { parts: [{ text: 'Xin chào.' }] },
    }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await translateArticleChunk({
    params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' }, body: { cursor: 0 },
  }, response);
  assert.equal(response.payload.data.text, 'Xin chào.');
  assert.match(models[0], /gemini-3\.1-flash-lite:generateContent$/);
  assert.match(models[1], /gemini-3\.5-flash-lite:generateContent$/);
});

test('resumes a partially saved translation from the next article chunk', async (context) => {
  const content = '0:00\t' + 'A complete sentence. '.repeat(450);
  const chunks = getTranslationChunks(content);
  assert.equal(chunks.length, 2);
  context.mock.method(Article, 'findOne', async () => ({ title: 'Lesson', content }));
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: 'Phần đầu tiên.' }]);
  context.mock.method(globalThis, 'fetch', async () => {
    assert.fail('Checking a saved translation must not call Gemini');
  });
  const response = { json(payload) { this.payload = payload; } };

  await getSavedArticleTranslation({ params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } }, response);
  assert.deepEqual(response.payload.data, {
    text: 'Phần đầu tiên.',
    nextCursor: 1,
    totalChunks: 2,
    readingProgress: null,
  });
});

test('keeps a saved translation after the article title changes', async (context) => {
  let title = 'Original title';
  let originalHash;
  context.mock.method(Article, 'findOne', async () => ({ title, content: '0:00\tHello there.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async ({ sourceHash }) => {
    if (!originalHash) originalHash = sourceHash;
    return sourceHash === originalHash ? [{ cursor: 0, text: 'Xin chào.' }] : [];
  });
  const request = { params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } };
  const response = { json(payload) { this.payload = payload; } };

  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.nextCursor, null);
  title = 'Updated title';
  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.text, 'Xin chào.');
  assert.equal(response.payload.data.nextCursor, null);
});

test('recovers a legacy translation saved before the title was changed', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ title: 'Renamed article', content: '0:00\tHello there.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async ({ sourceHash }) => sourceHash ? [] : [
    { sourceHash: 'old-title-hash', cursor: 0, text: 'Xin chào.' },
    { sourceHash: 'another-language-hash', cursor: 0, text: 'Hola, ¿cómo estás?' },
  ]);
  context.mock.method(globalThis, 'fetch', async () => assert.fail('Saved translation must not call AI'));
  const request = { params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } };
  const response = { json(payload) { this.payload = payload; } };

  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.text, 'Xin chào.');
  assert.equal(response.payload.data.nextCursor, null);
  await getSavedArticleTranslation({ ...request, headers: { 'x-native-language': 'es' } }, response);
  assert.equal(response.payload.data.text, 'Hola, ¿cómo estás?');
  assert.equal(response.payload.data.nextCursor, null);
});

test('does not reuse a translation after the article content changes', async (context) => {
  let content = '0:00\tHello there.';
  let savedHash;
  context.mock.method(Article, 'findOne', async () => ({ title: 'A lesson', content }));
  context.mock.method(ArticleTranslationChunk, 'find', async ({ sourceHash }) => {
    if (!savedHash) savedHash = sourceHash;
    const saved = { sourceHash: savedHash, languageCode: 'vi', cursor: 0, text: 'Xin chào.' };
    return sourceHash === savedHash || sourceHash === undefined ? [saved] : [];
  });
  const request = { params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } };
  const response = { json(payload) { this.payload = payload; } };

  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.text, 'Xin chào.');
  content = '0:00\tA different article.';
  await getSavedArticleTranslation(request, response);
  assert.deepEqual(response.payload.data, { text: '', nextCursor: 0, totalChunks: 1, readingProgress: null });
});

test('keeps full article translations separate for each native language', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ title: 'Lesson', content: '0:00\tHello there.' }));
  const hashes = [];
  context.mock.method(ArticleTranslationChunk, 'find', async ({ sourceHash }) => {
    hashes.push(sourceHash);
    return [];
  });
  const response = { json(payload) { this.payload = payload; } };
  const base = { params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' } };
  await getSavedArticleTranslation(base, response);
  await getSavedArticleTranslation({ ...base, headers: { 'x-native-language': 'es' } }, response);
  assert.notEqual(hashes[0], hashes[3]);
});

test('rejects translation cursors beyond the owned article', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ content: '0:00\tHello.' }));
  await assert.rejects(translateArticleChunk({
    params: { id: 'article-id' },
    user: { _id: 'user-id', role: 'admin' },
    body: { cursor: 1 },
  }, {}), { statusCode: 400 });
});

test('returns the next cursor for a long article and rejects truncated AI output', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async () => ({ content: '0:00\t' + 'A complete sentence. '.repeat(600) }));
  context.mock.method(ArticleTranslationChunk, 'findOne', async () => null);
  context.mock.method(ArticleTranslationChunk, 'create', async () => ({}));
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Một phần của bài viết.' }] } }],
  }));
  const response = { json(payload) { this.payload = payload; } };
  await translateArticleChunk({
    params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' }, body: { cursor: 0 },
  }, response);
  assert.equal(response.payload.data.nextCursor, 1);
  assert.ok(response.payload.data.totalChunks > 1);

  context.mock.restoreAll();
  context.mock.method(Article, 'findOne', async () => ({ content: '0:00\tHello.' }));
  context.mock.method(ArticleTranslationChunk, 'findOne', async () => null);
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'Xin chào' }] } }],
  }));
  await assert.rejects(translateArticleChunk({
    params: { id: 'article-id' }, user: { _id: 'user-id', role: 'admin' }, body: { cursor: 0 },
  }, {}), { statusCode: 502, message: 'AI returned an incomplete article translation. Please try again.' });
});

test('denies full-article translation to regular users before accessing the article', async (context) => {
  context.mock.method(Article, 'findOne', () => {
    throw new Error('Article lookup must not run.');
  });
  await assert.rejects(translateArticleChunk({
    params: { id: 'article-id' },
    user: { _id: 'user-id', role: 'user' },
    body: { cursor: 0 },
  }, {}), { statusCode: 403 });
  await assert.rejects(getSavedArticleTranslation({
    params: { id: 'article-id' },
    user: { _id: 'user-id', role: 'user' },
  }, {}), { statusCode: 403 });
});

test('allows a learner with full article translation permission to read saved text', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ title: 'Lesson', content: '0:00\tHello.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: 'Xin chào.' }]);
  const response = { json(payload) { this.payload = payload; } };
  await getSavedArticleTranslation({
    params: { id: 'article-id' },
    user: { _id: 'user-id', role: 'user', permissions: { fullArticleTranslation: true } },
  }, response);
  assert.equal(response.payload.data.text, 'Xin chào.');
});

test('deleting an article also removes its saved translation chunks', async (context) => {
  context.mock.method(Article, 'findOneAndDelete', async () => ({ _id: 'article-id', id: 'article-id' }));
  let deletedFilter;
  context.mock.method(ArticleTranslationChunk, 'deleteMany', async (filter) => {
    deletedFilter = filter;
  });
  let deletedAudioFilter;
  context.mock.method(ArticleNarrationChunk, 'deleteMany', async (filter) => {
    deletedAudioFilter = filter;
  });
  const response = { json(payload) { this.payload = payload; } };

  await deleteArticle({ params: { id: 'article-id' }, user: { _id: 'user-id' } }, response);
  assert.deepEqual(deletedFilter, { article: 'article-id', user: 'user-id' });
  assert.deepEqual(deletedAudioFilter, { article: 'article-id', user: 'user-id' });
  assert.deepEqual(response.payload, { data: { id: 'article-id' } });
});
