import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { addArticleComment, addWritingComment } from '../src/controllers/text-comment-controller.js';
import { getWritingSession } from '../src/controllers/writing-chat-controller.js';
import { Article } from '../src/models/Article.js';
import { WritingSession } from '../src/models/WritingSession.js';
import { articleCommentSchema, writingCommentSchema } from '../src/schemas/request-schemas.js';
import { serializeArticle, serializeArticleSummary } from '../src/utils/serializers.js';

const user = { _id: new mongoose.Types.ObjectId() };
const params = { id: new mongoose.Types.ObjectId().toString() };
const messageId = new mongoose.Types.ObjectId().toString();
const selection = { start: 2, quote: 'went', body: 'Thì quá khứ' };
function recorder() {
  return {
    status(code) { this.code = code; return this; },
    json({ data }) { this.data = data; },
  };
}

test('comment inputs require nonempty text, a bounded note and valid anchors', () => {
  for (const invalid of [{ start: -1 }, { start: 0.5 }, { body: ' ' }, { body: 'a'.repeat(2001) }, { quote: '' }]) {
    assert.equal(articleCommentSchema.safeParse({ ...selection, ...invalid }).success, false);
  }
  assert.equal(writingCommentSchema.safeParse({ ...selection, messageId, source: 'pendingQuestion' }).success, false);
  assert.equal(writingCommentSchema.parse({ ...selection, messageId, source: 'correction:0' }).source, 'correction:0');
});

test('article comments persist on exactly one occurrence and stay out of summaries', async (t) => {
  const content = '0:00\tI went\r\n0:01\tI went';
  const article = new Article({ _id: params.id, user: user._id, title: 'Trip', content });
  t.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: params.id, user: user._id });
    return article;
  });
  t.mock.method(Article.collection, 'updateOne', async (filter, update) => {
    assert.equal(filter.user.toString(), user._id.toString());
    article.comments.push(update.$push.comments);
    return { matchedCount: 1 };
  });
  const response = recorder();
  const body = { ...selection, start: content.replace('\r', '').lastIndexOf('went') };
  await addArticleComment({ user, params, body }, response);
  assert.equal(response.code, 201);
  assert.deepEqual(serializeArticle(article).comments, [response.data]);
  assert.equal(response.data.start, body.start);
  assert.equal(serializeArticleSummary(article).comments, undefined);
});

test('rejects mismatched text or inaccessible resources before updating', async (t) => {
  t.mock.method(Article, 'findOne', async () => ({ content: 'I go' }));
  t.mock.method(WritingSession, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: params.id, user: user._id, 'messages._id': messageId });
    return null;
  });
  await assert.rejects(addArticleComment({ user, params, body: selection }, recorder()), { statusCode: 400 });
  await assert.rejects(addWritingComment({ user, params, body: { ...selection, messageId, source: 'text' } }, recorder()),
    { statusCode: 404 });
});

test('a writing comment attaches to the corrected answer on the owned message', async (t) => {
  const session = new WritingSession({ _id: params.id, user: user._id, topic: 'open',
    messages: [{ _id: messageId, role: 'assistant', text: 'Try again.', correctedAnswer: 'I  went home.' }] });
  t.mock.method(WritingSession, 'findOne', async () => session);
  t.mock.method(WritingSession.collection, 'updateOne', async (filter, update) => {
    assert.equal(filter.user.toString(), user._id.toString());
    assert.equal(filter['messages._id'].toString(), messageId);
    session.messages[0].comments.push(update.$push['messages.$.comments']);
    return { matchedCount: 1 };
  });
  const response = recorder();
  await addWritingComment({ user, params, body: { ...selection, messageId, source: 'correctedAnswer' } }, response);
  const loaded = recorder();
  await getWritingSession({ user, params }, loaded);
  assert.deepEqual(loaded.data.messages[0].comments, [response.data]);
  assert.equal(response.data.source, 'correctedAnswer');
});
