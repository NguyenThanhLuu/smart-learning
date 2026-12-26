import assert from 'node:assert/strict';
import test from 'node:test';

import { Article } from '../src/models/Article.js';
import { ArticleTranslationChunk } from '../src/models/ArticleTranslationChunk.js';
import { getSavedArticleTranslation } from '../src/controllers/article-ai-controller.js';
import { saveTranslatedReadingProgress } from '../src/controllers/article-narration-progress-controller.js';
import { translatedReadingProgressSchema } from '../src/schemas/request-schemas.js';

function fixture(context) {
  const translation = Array.from({ length: 140 }, (_, index) => `từ${index}`).join(' ');
  const article = { title: 'History', content: 'The history of Singapore.', highlightTo: '0:03',
    narrationProgress: { segmentIndex: 1 }, translatedNarrationProgress: { segmentIndex: 2 },
    async save() {} };
  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-1', user: 'owner-1' });
    return article;
  });
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: translation }]);
  const request = { params: { id: 'article-1' }, user: { _id: 'owner-1', role: 'admin' },
    body: { segmentIndex: 1, text: translation.split(' ').slice(65, 130).join(' ') } };
  const response = { json(payload) { this.payload = payload; } };
  return { article, request, response };
}

test('translation reading bookmarks persist separately from original and listening positions', async (context) => {
  const { article, request, response } = fixture(context);
  await saveTranslatedReadingProgress(request, response);
  assert.deepEqual(response.payload.data, { segmentIndex: 1 });
  assert.equal(article.highlightTo, '0:03');
  assert.equal(article.narrationProgress.segmentIndex, 1);
  assert.equal(article.translatedNarrationProgress.segmentIndex, 2);
  article.title = 'Renamed history';
  await getSavedArticleTranslation(request, response);
  assert.deepEqual(response.payload.data.readingProgress, { segmentIndex: 1 });
});

test('a bookmark is not returned for changed translation content', async (context) => {
  const { request, response } = fixture(context);
  await saveTranslatedReadingProgress(request, response);
  context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: 'Bản dịch đã thay đổi.' }]);
  await getSavedArticleTranslation(request, response);
  assert.equal(response.payload.data.readingProgress, null);
});

test('translation reading bookmarks reject unrelated text and invalid section indexes', async (context) => {
  const { request, response } = fixture(context);
  for (const body of [{ segmentIndex: 1, text: 'Unrelated content.' },
    { segmentIndex: 999, text: request.body.text }, { segmentIndex: 0, text: request.body.text }]) {
    await assert.rejects(saveTranslatedReadingProgress({ ...request, body }, response), { statusCode: 400 });
  }
  assert.equal(response.payload, undefined);
});

test('reading bookmarks require an owned article and a complete saved translation', async (context) => {
  const { request, response } = fixture(context);
  context.mock.method(Article, 'findOne', async () => null);
  await assert.rejects(saveTranslatedReadingProgress(request, response), { statusCode: 404 });
  context.mock.method(Article, 'findOne', async () => ({ title: 'History', content: 'English history.' }));
  context.mock.method(ArticleTranslationChunk, 'find', async () => []);
  await assert.rejects(saveTranslatedReadingProgress(request, response), { statusCode: 409 });
});

test('translated reading position input rejects malformed and unexpected fields', () => {
  for (const body of [{ segmentIndex: -1, text: 'Hello' }, { segmentIndex: 1.5, text: 'Hello' },
    { segmentIndex: 0, text: '' }, { segmentIndex: 0, text: 'Hello', user: 'another-user' }]) {
    assert.equal(translatedReadingProgressSchema.safeParse(body).success, false);
  }
});
