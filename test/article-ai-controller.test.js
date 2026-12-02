import assert from 'node:assert/strict';
import test from 'node:test';

import { explainSelection, translateSegment } from '../src/controllers/article-ai-controller.js';
import { Article } from '../src/models/Article.js';

const article = { content: 'I have lots of questions. Here are some answers.' };
const request = {
  params: { id: 'article-id' },
  user: { _id: 'user-id' },
  body: { text: 'lots', segment: 'I have lots of questions.' },
};

test('explains a selection using article context and returns vocabulary fields', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'user-id' });
    return article;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /I have lots of questions/);
    assert.match(prompt, /General American English IPA/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ pronunciation: '/lɑts/', meaning: 'rất nhiều' }) }] } }] }),
    };
  });
  const response = { json(payload) { this.payload = payload; } };
  await explainSelection(request, response);
  assert.deepEqual(response.payload.data, {
    text: 'lots',
    pronounce: 'lɑts',
    meaning: 'rất nhiều',
  });
});

test('rejects text outside the owned article before calling Gemini', async (context) => {
  context.mock.method(Article, 'findOne', async () => article);
  await assert.rejects(
    explainSelection({ ...request, body: { text: 'outside', segment: request.body.segment } }, {}),
    { statusCode: 400 }
  );
});

test('streams Gemini text chunks as translation events', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async () => article);
  const encoder = new TextEncoder();
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /Translate ONLY the English caption/);
    assert.doesNotMatch(prompt, /Here are some answers/);
    return {
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Rất "}]}}]}\n'));
          controller.enqueue(encoder.encode('\ndata: {"candidates":[{"content":{"parts":[{"text":"nhiều"}]}}]}\n\n'));
          controller.close();
        },
      }),
    };
  });
  const events = [];
  const response = {
    on() {},
    setHeader() {},
    flushHeaders() {},
    write(chunk) { events.push(chunk); },
    end() {},
  };
  await translateSegment({ ...request, body: { text: request.body.segment, segment: request.body.segment } }, response);
  assert.deepEqual(events.map((event) => JSON.parse(event.slice(6))), [
    { text: 'Rất ' },
    { text: 'nhiều' },
    { done: true },
  ]);
});

test('uses the fallback model before starting a translation stream after a 503', async (context) => {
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
  context.mock.method(Article, 'findOne', async () => article);
  context.mock.method(console, 'warn', () => {});
  context.mock.method(console, 'info', () => {});
  const urls = [];
  context.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    if (urls.length === 1) {
      return { ok: false, status: 503, json: async () => ({ error: { status: 'UNAVAILABLE' } }) };
    }
    return {
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"Rất nhiều"}]}}]}\n\n'));
          controller.close();
        },
      }),
    };
  });
  const events = [];
  const response = {
    on() {},
    setHeader() {},
    flushHeaders() {},
    write(chunk) { events.push(JSON.parse(chunk.slice(6))); },
    end() {},
  };

  await translateSegment({ ...request, body: { text: request.body.segment, segment: request.body.segment } }, response);
  assert.match(urls[0], /gemini-3\.1-flash-lite:streamGenerateContent\?alt=sse$/);
  assert.match(urls[1], /gemini-3\.5-flash-lite:streamGenerateContent\?alt=sse$/);
  assert.deepEqual(events, [{ text: 'Rất nhiều' }, { done: true }]);
});

test('stops a translation that grows far beyond the selected caption', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(Article, 'findOne', async () => article);
  const event = JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Extra detail. '.repeat(30) }] } }] });
  context.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${event}\n\n`));
        controller.close();
      },
    }),
  }));
  const events = [];
  const response = {
    on() {},
    setHeader() {},
    flushHeaders() {},
    write(chunk) { events.push(JSON.parse(chunk.slice(6))); },
    end() {},
  };
  await translateSegment({ ...request, body: { text: request.body.segment, segment: request.body.segment } }, response);
  assert.equal(events.length, 1);
  assert.match(events[0].error, /longer than the selected section/);
});
