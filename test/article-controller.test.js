import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import {
  createArticle,
  getArticle,
  listArticles,
  updateArticle,
} from '../src/controllers/article-controller.js';
import { Article } from '../src/models/Article.js';
import { updateArticleSchema } from '../src/schemas/request-schemas.js';

function createResponseRecorder() {
  return {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
    },
  };
}

test('creates an article with timestamps and at most 65 words per stored section', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const words = ['7:30', 'a.m.', ...Array(199).fill('word')];
  const content = words.join(' ');
  let storedArticle;
  context.mock.method(Article, 'exists', async () => null);

  context.mock.method(Article, 'create', async (attributes) => {
    storedArticle = new Article(attributes);
    await storedArticle.validate();
    return storedArticle;
  });

  const response = createResponseRecorder();
  await createArticle(
    { user: { _id: userId }, body: { title: 'Long article', content } },
    response
  );

  const sections = storedArticle.content
    .split('\n')
    .map((line) => line.split('\t'));
  assert.deepEqual(
    sections.map(([timestamp]) => timestamp),
    ['0:00', '0:01', '0:02', '0:03']
  );
  assert.deepEqual(
    sections.map(([, text]) => text.split(' ').length),
    [65, 65, 65, 6]
  );
  assert.equal(sections.map(([, text]) => text).join(' '), content);
  assert.equal(response.statusCode, 201);
  assert.equal(storedArticle.normalizedTitle, 'long article');
  assert.equal(response.payload.data.content, storedArticle.content);
});

test('preserves timestamps copied from YouTube when creating an article', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const transcripts = [
    '7:18\nOpening words.\n7:32\nThe next section.',
    '7:187 phút, 18 giâyNội dung tiếng Việt.1:02:031 giờ, 2 phút, 3 giâyNội dung tiếp theo.',
    '0:055 secondsFirst segment.0:1010 secondsSecond segment.',
    '0:00\tAlready generated section.\n0:01\tThe next section.',
  ];
  context.mock.method(Article, 'exists', async () => null);

  context.mock.method(
    Article,
    'create',
    async (attributes) => new Article(attributes)
  );

  for (const content of transcripts) {
    const response = createResponseRecorder();
    await createArticle(
      { user: { _id: userId }, body: { title: 'Transcript', content } },
      response
    );
    assert.equal(response.payload.data.content, content);
  }
});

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

test('validates article title edits and keeps bookmark updates compatible', () => {
  assert.deepEqual(updateArticleSchema.parse({ title: '  New title  ' }), { title: 'New title' });
  assert.deepEqual(updateArticleSchema.parse({ highlightTo: '0:02' }), { highlightTo: '0:02' });
  assert.equal(updateArticleSchema.safeParse({ title: '   ' }).success, false);
  assert.equal(updateArticleSchema.safeParse({ title: 'x'.repeat(501) }).success, false);
  assert.equal(updateArticleSchema.safeParse({}).success, false);
});

test('updates only the title of an article owned by the current user', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const articleId = new mongoose.Types.ObjectId();
  const content = '0:00\tOriginal article text.';
  context.mock.method(Article, 'exists', async () => null);
  context.mock.method(Article, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: articleId, user: userId });
    assert.deepEqual(update, { title: 'Revised title', normalizedTitle: 'revised title' });
    assert.deepEqual(options, { returnDocument: 'after', runValidators: true });
    return new Article({ _id: articleId, user: userId, title: update.title, content });
  });

  const response = createResponseRecorder();
  await updateArticle({ params: { id: articleId }, user: { _id: userId },
    body: { title: 'Revised title' } }, response);

  assert.equal(response.payload.data.title, 'Revised title');
  assert.equal(response.payload.data.content, content);
});

test('rejects an article title already used by the same account', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  context.mock.method(Article, 'exists', async (filter) => {
    assert.equal(filter.user, userId);
    assert.deepEqual(filter.$or[0], { normalizedTitle: 'existing title' });
    return { _id: new mongoose.Types.ObjectId() };
  });
  context.mock.method(Article, 'create', async () => { throw new Error('A duplicate must not be created.'); });
  await assert.rejects(
    createArticle({ user: { _id: userId }, body: { title: ' Existing   TITLE ', content: 'Text' } }, createResponseRecorder()),
    { statusCode: 409 }
  );
});

test('rejects renaming an article to another article title', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const articleId = new mongoose.Types.ObjectId();
  context.mock.method(Article, 'exists', async (filter) => {
    assert.equal(filter.user, userId);
    assert.deepEqual(filter._id, { $ne: articleId });
    return { _id: new mongoose.Types.ObjectId() };
  });
  context.mock.method(Article, 'findOneAndUpdate', async () => { throw new Error('A duplicate title must not be saved.'); });
  await assert.rejects(
    updateArticle({ params: { id: articleId }, user: { _id: userId }, body: { title: 'Existing title' } }, createResponseRecorder()),
    { statusCode: 409 }
  );
});
