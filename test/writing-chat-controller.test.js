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
    assert.match(prompt, /I go to Japan yesterday/);
    assert.match(prompt, /rewrite their sentence/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        reply: 'Good idea! Please rewrite your sentence using the past tense.',
        needsRewrite: true,
        corrections: [{ original: 'I go', suggestion: 'I went', explanation: 'Dùng thì quá khứ vì sự việc đã xảy ra hôm qua.' }],
      }) }] } }] }),
    };
  });
  context.mock.method(WritingSession, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { _id: session._id, user: 'admin-id', revision: 2 });
    assert.equal(update.$push.messages.$each[0].text, 'I go to Japan yesterday');
    assert.equal(update.$push.messages.$each[1].corrections[0].suggestion, 'I went');
    return { ...session, messages: [...session.messages, ...update.$push.messages.$each], updatedAt: new Date() };
  });
  const response = { json(payload) { this.payload = payload; } };
  await sendWritingMessage({ params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: 'I go to Japan yesterday' } }, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);
  assert.equal(response.payload.data.messages.at(-1).corrections.length, 1);
});

test('writing tutor cannot access another user session', async (context) => {
  context.mock.method(WritingSession, 'findOne', async () => null);
  await assert.rejects(sendWritingMessage({ params: { id: 'other-session' }, user: { _id: 'admin-id' }, body: { text: 'Hello' } }, {}), { statusCode: 404 });
});
