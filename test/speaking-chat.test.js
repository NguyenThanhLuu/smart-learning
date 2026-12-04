import assert from 'node:assert/strict';
import test from 'node:test';

import { createSpeakingSession, saveSpeakingTurn } from '../src/controllers/speaking-chat-controller.js';
import { SpeakingSession } from '../src/models/SpeakingSession.js';
import { speakingTurnSchema } from '../src/schemas/request-schemas.js';
import { buildSpeakingInstructions, createSpeakingLiveToken } from '../src/utils/speaking-live.js';
import { getSpeakingTopic } from '../src/utils/speaking-topics.js';

const userId = '507f1f77bcf86cd799439011';

function makeResponse() {
  return { status(code) { this.statusCode = code; return this; }, json(value) { this.payload = value; } };
}

test('speaking token is limited to the Live model and keeps the API key on the server', async (context) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => { if (previous === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previous; });
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /\/v1beta\/auth_tokens$/u);
    assert.equal(options.headers['x-goog-api-key'], 'test-key');
    const body = JSON.parse(options.body);
    assert.equal(body.uses, 1);
    assert.equal(body.bidiGenerateContentSetup.model, 'models/gemini-4-live');
    assert.deepEqual(body.bidiGenerateContentSetup.generationConfig.responseModalities, ['AUDIO']);
    return { ok: true, json: async () => ({ name: 'short-lived-token' }) };
  });
  const credential = await createSpeakingLiveToken();
  assert.equal(credential.token, 'short-lived-token');
  assert.equal(JSON.stringify(credential).includes('test-key'), false);
});

test('speaking prompt keeps a correction pending after resuming a conversation', () => {
  const prompt = buildSpeakingInstructions({
    pendingCorrection: 'I went to Paris last year.',
    recentTurns: [{ learnerText: 'I go to Paris last year.', tutorText: 'Try that again.', outcome: 'correction' }],
  });
  assert.match(prompt, /You are Lisa/u);
  assert.match(prompt, /I went to Paris last year/u);
  assert.match(prompt, /conversation history/u);
  assert.equal(getSpeakingTopic('travel')?.id, 'travel');
});

test('a new speaking conversation starts without choosing a topic', async (context) => {
  context.mock.method(SpeakingSession, 'create', async (values) => new SpeakingSession(values));
  const response = makeResponse();
  await createSpeakingSession({ user: { _id: userId }, body: {} }, response);
  assert.equal(response.statusCode, 201);
  assert.equal(response.payload.data.topic, 'free-chat');
});

test('an interrupted Live turn saves its transcript once for the session owner', async (context) => {
  const session = new SpeakingSession({ user: userId, topic: 'free-chat' });
  const turn = speakingTurnSchema.parse({ eventId: crypto.randomUUID(), outcome: 'live', learnerText: 'Can you explain that?', tutorText: '' });
  context.mock.method(SpeakingSession, 'findOneAndUpdate', async (filter, update) => {
    assert.deepEqual(filter, { _id: session.id, user: userId, 'turns.eventId': { $ne: turn.eventId } });
    if (session.turns.length) return null;
    session.turns.push(...update.$push.turns.$each);
    return session;
  });
  context.mock.method(SpeakingSession, 'findOne', async () => session);
  const response = makeResponse();
  const request = { params: { id: session.id }, user: { _id: userId }, body: turn };
  await saveSpeakingTurn(request, response);
  await saveSpeakingTurn(request, response);
  assert.equal(response.payload.data.turns.length, 1);
  assert.equal(response.payload.data.turns[0].learnerText, 'Can you explain that?');
  assert.equal(response.payload.data.turns[0].tutorText, '');
});

test('speaking corrections remain pending through clarification and clear after a successful repeat', async (context) => {
  const session = new SpeakingSession({ user: userId, topic: 'travel' });
  context.mock.method(SpeakingSession, 'findOne', async (filter) => {
    assert.equal(filter.user, userId);
    return session;
  });
  context.mock.method(session, 'save', async () => session);
  const request = { params: { id: session._id.toString() }, user: { _id: userId } };
  const response = makeResponse();
  const base = { eventId: crypto.randomUUID(), learnerText: 'I go to Paris last year.', tutorText: 'Try again.', correctedSentence: 'I went to Paris last year.', explanationVi: 'Dùng went cho quá khứ.' };
  request.body = speakingTurnSchema.parse({ ...base, outcome: 'correction' });
  await saveSpeakingTurn(request, response);
  assert.equal(response.payload.data.pendingCorrection, 'I went to Paris last year.');

  request.body = speakingTurnSchema.parse({ ...base, eventId: crypto.randomUUID(), outcome: 'clarification', learnerText: 'Why went?', correctedSentence: '', explanationVi: '', tutorText: 'Went is the past tense of go.' });
  await saveSpeakingTurn(request, response);
  assert.equal(response.payload.data.pendingCorrection, 'I went to Paris last year.');

  request.body = speakingTurnSchema.parse({ ...base, eventId: crypto.randomUUID(), outcome: 'pass', learnerText: 'I went to Paris last year.', correctedSentence: '', explanationVi: '', tutorText: 'Great. Where did you go next?' });
  await saveSpeakingTurn(request, response);
  assert.equal(response.payload.data.pendingCorrection, '');
  assert.equal(response.payload.data.turns.length, 3);
});

