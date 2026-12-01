import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import {
  getArticle,
  listArticles,
} from '../src/controllers/article-controller.js';
import { Article } from '../src/models/Article.js';

function createResponseRecorder() {
  return {
    json(payload) {
      this.payload = payload;
    },
  };
}

test('lists bounded article previews for the current user without returning full text', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const articleId = new mongoose.Types.ObjectId();
  const content = 'Long reading passage. '.repeat(10_000);
  const createdAt = new Date('2026-12-01T04:00:00Z');

  context.mock.method(Article, 'aggregate', async (pipeline) => {
    assert.deepEqual(pipeline[0], { $match: { user: userId } });
    assert.deepEqual(pipeline[1], { $sort: { createdAt: -1 } });
    const projection = pipeline[2].$project;
    assert.equal(Object.hasOwn(projection, 'content'), false);
    assert.deepEqual(projection.preview.$substrCP, [
      { $ifNull: ['$content', ''] },
      0,
      1200,
    ]);

    return [
      {
        _id: articleId,
        user: userId,
        title: 'Long article',
        highlightTo: '0:02',
        createdAt,
        preview: content.slice(0, 1200),
      },
    ];
  });

  const response = createResponseRecorder();
  await listArticles(
    { query: { view: 'summary' }, user: { _id: userId } },
    response
  );

  const [article] = response.payload.data;
  assert.equal(article.id, articleId.toString());
  assert.equal(article.title, 'Long article');
  assert.equal(article.highlightTo, '0:02');
  assert.equal(article.created_at, createdAt.toISOString());
  assert.equal(article.preview, content.slice(0, 1200));
  assert.equal(Object.hasOwn(article, 'content'), false);
});

test('returns the complete text when opening an article', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const articleId = new mongoose.Types.ObjectId();
  const content = 'Complete article body. '.repeat(1000);

  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: articleId, user: userId });
    return { _id: articleId, user: userId, title: 'Long article', content };
  });

  const response = createResponseRecorder();
  await getArticle(
    { params: { id: articleId }, user: { _id: userId } },
    response
  );

  assert.equal(response.payload.data.content, content);
});
