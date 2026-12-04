import assert from 'node:assert/strict';
import test from 'node:test';

import { askArticleSelection } from '../src/controllers/article-ai-controller.js';
import { askWritingSelection } from '../src/controllers/writing-chat-controller.js';
import { requireFeature } from '../src/middleware/require-feature.js';
import { Article } from '../src/models/Article.js';
import { WritingSession } from '../src/models/WritingSession.js';

function mockGemini(context, checkPrompt) {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  return context.mock.method(globalThis, 'fetch', async (_url, options) => {
    checkPrompt(JSON.parse(options.body).contents[0].parts[0].text);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ reply: 'This is a conditional form.' }) }] } }] });
  });
}

test('article selection popup answers from the owned article without creating a writing session', async (context) => {
  context.mock.method(Article, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'article-id', user: 'learner-id' });
    return { content: '[00:00] I would have gone if I had time.' };
  });
  mockGemini(context, (prompt) => {
    assert.match(prompt, /would have gone/u);
    assert.match(prompt, /I would have gone if I had time/u);
    assert.match(prompt, /Why is gone used here/u);
  });
  const response = { json(payload) { this.payload = payload; } };
  await askArticleSelection({ params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'would have gone', segment: 'I would have gone if I had time.', question: 'Why is gone used here?', history: [] },
  }, response);
  assert.equal(response.payload.data.reply, 'This is a conditional form.');
});

test('article selection popup rejects text outside the owned article before calling AI', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ content: 'This is the article.' }));
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('AI should not be called'); });
  await assert.rejects(askArticleSelection({ params: { id: 'article-id' }, user: { _id: 'learner-id' },
    body: { text: 'unrelated', segment: 'This is the article.', question: 'Why?', history: [] },
  }, {}), { statusCode: 400 });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('chat selection popup uses the owned message and previous popup questions', async (context) => {
  context.mock.method(WritingSession, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'session-id', user: 'learner-id' });
    return { messages: [{ _id: { toString: () => 'message-id' }, role: 'assistant', text: 'Please rewrite.',
      correctedAnswer: 'I went to Japan yesterday.' }] };
  });
  mockGemini(context, (prompt) => {
    assert.match(prompt, /I went to Japan yesterday/u);
    assert.match(prompt, /Why went instead of go/u);
    assert.match(prompt, /Can you show another example/u);
  });
  const response = { json(payload) { this.payload = payload; } };
  await askWritingSelection({ params: { id: 'session-id' }, user: { _id: 'learner-id' },
    body: { messageId: 'message-id', text: 'went', question: 'Can you show another example?',
      history: [{ role: 'user', text: 'Why went instead of go?' }, { role: 'assistant', text: 'It is the past tense.' }] },
  }, response);
  assert.equal(response.payload.data.reply, 'This is a conditional form.');
});

test('chat selection popup rejects missing conversations and requires writing tutor access', async (context) => {
  context.mock.method(WritingSession, 'findOne', async () => null);
  await assert.rejects(askWritingSelection({ params: { id: 'other-session' }, user: { _id: 'learner-id' },
    body: { messageId: 'message-id', text: 'went', question: 'Why?', history: [] },
  }, {}), { statusCode: 404 });
  let denied;
  requireFeature('writingTutor')({ user: { role: 'user', permissions: { writingTutor: false } } }, {}, (error) => { denied = error; });
  assert.equal(denied.statusCode, 403);
});
