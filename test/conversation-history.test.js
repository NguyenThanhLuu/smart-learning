import assert from 'node:assert/strict';
import test from 'node:test';

import { speakingHistory } from '../src/controllers/speaking-chat-controller.js';
import { writingHistory } from '../src/controllers/writing-chat-controller.js';
import { SpeakingSession } from '../src/models/SpeakingSession.js';
import { WritingSession } from '../src/models/WritingSession.js';
import { conversationTitleSchema } from '../src/schemas/request-schemas.js';

const request = { user: { _id: 'owner' }, params: { id: 'session' } };

test('renames a conversation through the owner filter without changing its topic', async (context) => {
  context.mock.method(SpeakingSession, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { user: 'owner', _id: 'session' });
    assert.deepEqual(update, { $set: { title: 'Weekend practice' } });
    return { _id: 'session', topic: 'free-chat', title: update.$set.title };
  });
  const response = { json(payload) { this.payload = payload; } };
  const body = conversationTitleSchema.parse({ title: '  Weekend practice  ' });
  await speakingHistory.rename({ ...request, body }, response);
  assert.equal(response.payload.data.title, 'Weekend practice');
  assert.equal(response.payload.data.topic, 'free-chat');
});

test('deletes one or all sessions only within the current owner and visible history', async (context) => {
  const scope = { topic: { $ne: 'language-questions' }, user: 'owner' };
  context.mock.method(WritingSession, 'deleteOne', async (filter) => {
    assert.deepEqual(filter, { ...scope, _id: 'session' });
    return { deletedCount: 0 };
  });
  context.mock.method(WritingSession, 'deleteMany', async (filter) => {
    assert.deepEqual(filter, scope);
    return { deletedCount: 10 };
  });
  await assert.rejects(writingHistory.remove(request, {}), { statusCode: 404 });
  const response = { status(code) { this.statusCode = code; return this; }, end() {} };
  await writingHistory.clear(request, response);
  assert.equal(response.statusCode, 204);
});
