import assert from 'node:assert/strict';
import test from 'node:test';

import { sendWritingMessage } from '../src/controllers/writing-chat-controller.js';
import { requireRole } from '../src/middleware/require-role.js';
import { WritingSession } from '../src/models/WritingSession.js';

test('writing chat rejects a non-admin before the route handler', () => {
  let error;
  requireRole('admin')({ user: { role: 'user' } }, {}, (value) => { error = value; });
  assert.equal(error.statusCode, 403);
});

test('writing tutor gives a correction and saves both turns for the owner', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const session = {
    _id: { toString: () => 'session-id' }, user: 'admin-id', topic: 'travel', revision: 2,
    messages: [{ role: 'assistant', text: 'Where would you travel?' }],
  };
  context.mock.method(WritingSession, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'session-id', user: 'admin-id' });
    return session;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /travel/i);
    assert.match(prompt, /i go to japan yesterday/);
    assert.match(prompt, /Report EVERY distinct error/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        reply: 'Good idea! Please rewrite your sentence using the past tense.',
        revisionAccepted: true,
        nextQuestion: 'What else did you do in Japan?',
        correctedAnswer: 'I went to Japan yesterday.',
        corrections: [
          { original: 'i', suggestion: 'I', explanation: 'Viết hoa đại từ I.' },
          { original: 'go', suggestion: 'went', explanation: 'Dùng thì quá khứ vì sự việc đã xảy ra hôm qua.' },
          { original: 'japan', suggestion: 'Japan', explanation: 'Viết hoa tên quốc gia.' },
          { original: 'yesterday', suggestion: 'yesterday.', explanation: 'Thêm dấu chấm cuối câu.' },
        ],
      }) }] } }] }),
    };
  });
  context.mock.method(WritingSession, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { _id: session._id, user: 'admin-id', revision: 2 });
    assert.equal(update.$push.messages.$each[0].text, 'i go to japan yesterday');
    assert.equal(update.$push.messages.$each[1].corrections[1].suggestion, 'went');
    assert.equal(update.$push.messages.$each[1].correctedAnswer, 'I went to Japan yesterday.');
    return { ...session, messages: [...session.messages, ...update.$push.messages.$each], updatedAt: new Date() };
  });
  const response = { json(payload) { this.payload = payload; } };
  await sendWritingMessage({ params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: 'i go to japan yesterday' } }, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);
  assert.equal(response.payload.data.messages.at(-1).corrections.length, 4);
  assert.equal(response.payload.data.messages.at(-1).correctedAnswer, 'I went to Japan yesterday.');
  assert.doesNotMatch(response.payload.data.messages.at(-1).text, /What else did you do/u);
});

test('writing tutor holds the conversation until the full answer is corrected', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const session = {
    _id: { toString: () => 'session-id' }, topic: 'travel', revision: 1,
    messages: [
      { role: 'assistant', text: 'Where did you travel?' },
      { role: 'user', text: 'I go to Japan yesterday' },
      { role: 'assistant', text: 'Rewrite your answer.', needsRewrite: true,
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Dùng thì quá khứ.' }] },
    ],
  };
  context.mock.method(WritingSession, 'findOne', async () => session);
  context.mock.method(WritingSession, 'findOneAndUpdate', async (_filter, update) => {
    session.messages.push(...update.$push.messages.$each);
    session.revision += 1;
    return session;
  });
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /Previous answer needs a rewrite: true/);
    const result = [
      { reply: 'Let us move on.', revisionAccepted: true, nextQuestion: 'Where next?', corrections: [], correctedAnswer: '' },
      { reply: 'Let us move on.', revisionAccepted: false, nextQuestion: 'Where next?', correctedAnswer: 'I went to Japan yesterday.',
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Vẫn cần thì quá khứ.' }] },
      { reply: 'Good revision.', revisionAccepted: true, nextQuestion: 'What did you enjoy most in Japan?', corrections: [], correctedAnswer: '' },
    ][calls++];
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  const request = { params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: 'I go to Japan yesterday' } };
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);
  assert.doesNotMatch(response.payload.data.messages.at(-1).text, /Where next/u);

  request.body.text = 'I go to Japan yesterday.';
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);
  assert.doesNotMatch(response.payload.data.messages.at(-1).text, /Where next/u);

  request.body.text = 'I went to Japan yesterday.';
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, false);
  assert.match(response.payload.data.messages.at(-1).text, /What did you enjoy most in Japan\?/u);
});

test('writing tutor cannot access another user session', async (context) => {
  context.mock.method(WritingSession, 'findOne', async () => null);
  await assert.rejects(sendWritingMessage({ params: { id: 'other-session' }, user: { _id: 'admin-id' }, body: { text: 'Hello' } }, {}), { statusCode: 404 });
});
