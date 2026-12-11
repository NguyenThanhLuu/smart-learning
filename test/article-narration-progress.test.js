import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import {
  clearArticleNarrationProgress,
  saveArticleNarrationProgress,
} from '../src/controllers/article-narration-progress-controller.js';
import { Article } from '../src/models/Article.js';
import { serializeArticle } from '../src/utils/serializers.js';

test('saves an owned article listening position and exposes it in article detail', async (context) => {
  const article = {
    _id: 'article-id',
    title: 'Example',
    content: '0:00\tHello there.\n0:04\tHow are you?',
    user: 'learner-id',
    async save() { this.saved = true; },
  };
  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'learner-id' });
    return article;
  });
  const response = { json(payload) { this.payload = payload; } };
  await saveArticleNarrationProgress({
    params: { id: 'article-id' },
    user: { _id: 'learner-id' },
    body: { queueIndex: 1, text: 'How are you?', offsetSeconds: 2.4 },
  }, response);
  assert.equal(article.saved, true);
  assert.equal(article.narrationProgress.sourceHash, createHash('sha256').update(article.content).digest('hex'));
  assert.deepEqual(response.payload.data, { queueIndex: 1, text: 'How are you?', offsetSeconds: 2.4 });
  assert.deepEqual(serializeArticle(article).narrationProgress, response.payload.data);
  article.content = 'Updated article';
  assert.equal(serializeArticle(article).narrationProgress, null);
});

test('rejects a listening position outside the owned article', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ content: 'Hello there.', save: () => assert.fail('Must not save invalid text') }));
  await assert.rejects(saveArticleNarrationProgress({
    params: { id: 'article-id' },
    user: { _id: 'learner-id' },
    body: { queueIndex: 0, text: 'Another article', offsetSeconds: 0 },
  }, {}), { statusCode: 400 });
});

test('saves a position inside a sentence continued after a timestamp', async (context) => {
  const article = {
    content: '0:00\tI would say\n0:04\tthis is continuous.',
    async save() {},
  };
  context.mock.method(Article, 'findOne', async () => article);
  const response = { json(payload) { this.payload = payload; } };
  await saveArticleNarrationProgress({
    params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { queueIndex: 0, text: 'I would say this is continuous.', offsetSeconds: 0, segmentIndex: 1, audioStartSegmentIndex: 1 },
  }, response);
  assert.equal(article.narrationProgress.text, 'I would say this is continuous.');
  assert.equal(response.payload.data.segmentIndex, 1);
  assert.equal(response.payload.data.audioStartSegmentIndex, 1);
  assert.equal(serializeArticle(article).narrationProgress.segmentIndex, 1);
});

test('clears an owned article listening position after completion', async (context) => {
  context.mock.method(Article, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'learner-id' });
    assert.deepEqual(update, { $unset: { narrationProgress: 1 } });
    return { _id: 'article-id' };
  });
  const response = { json(payload) { this.payload = payload; } };
  await clearArticleNarrationProgress({ params: { id: 'article-id' }, user: { _id: 'learner-id' } }, response);
  assert.deepEqual(response.payload.data, { narrationProgress: null });
});
