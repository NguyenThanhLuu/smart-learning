import assert from 'node:assert/strict';
import test from 'node:test';

import { translateArticleChunk } from '../src/controllers/article-ai-controller.js';
import { Article } from '../src/models/Article.js';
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
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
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
});
