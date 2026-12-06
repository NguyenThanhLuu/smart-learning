import assert from 'node:assert/strict';
import test from 'node:test';

import { createWritingSession, explainWritingSelection, sendWritingMessage } from '../src/controllers/writing-chat-controller.js';
import { requireRole } from '../src/middleware/require-role.js';
import { WritingSession } from '../src/models/WritingSession.js';
import { writingSessionSchema } from '../src/schemas/request-schemas.js';

test('starts a writing conversation from the learner subject and keeps legacy topics valid', async (context) => {
  assert.equal(writingSessionSchema.safeParse({ subject: 'My weekend trip' }).success, true);
  assert.equal(writingSessionSchema.safeParse({ topic: 'travel' }).success, true);
  assert.equal(writingSessionSchema.safeParse({ subject: '' }).success, false);
  context.mock.method(WritingSession, 'create', async (value) => ({
    ...value, _id: 'writing-id', updatedAt: new Date('2026-12-06T00:00:00.000Z'),
  }));
  const response = { status(code) { assert.equal(code, 201); return this; }, json(payload) { this.payload = payload; } };
  await createWritingSession({ user: { _id: 'learner-id' }, body: { subject: 'My weekend trip' } }, response);
  assert.equal(response.payload.data.topic, 'open');
  assert.equal(response.payload.data.subject, 'My weekend trip');
  assert.equal(response.payload.data.title, 'My weekend trip');
  assert.match(response.payload.data.messages[0].text, /My weekend trip/u);
});

test('daily lesson recap uses all owned sessions and keeps an unfinished revision pending', async (context) => {
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const session = {
    _id: { toString: () => 'session-id' }, topic: 'travel', revision: 2,
    messages: [
      { role: 'user', text: 'I go yesterday', createdAt: now },
      { role: 'assistant', text: 'Please rewrite.', createdAt: now, needsRewrite: true,
        correctedAnswer: 'I went yesterday.', rewriteSourceText: 'I go yesterday',
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Dùng thì quá khứ.' }] },
    ],
  };
  const otherSession = { topic: 'work-study', messages: [
    { role: 'user', text: 'i study', createdAt: now },
    { role: 'assistant', text: 'Capitalize I.', createdAt: now,
      corrections: [{ original: 'i', suggestion: 'I', explanation: 'Viết hoa đại từ I.' }] },
  ] };
  context.mock.method(WritingSession, 'findOne', async () => session);
  context.mock.method(WritingSession, 'find', (filter) => {
    assert.equal(filter.user, 'learner-id');
    assert.equal(filter['messages.createdAt'].$gte.toISOString(), dayStart.toISOString());
    assert.equal(filter['messages.createdAt'].$lt.toISOString(), dayEnd.toISOString());
    return { select: () => ({ lean: async () => [session, otherSession] }) };
  });
  context.mock.method(WritingSession, 'findOneAndUpdate', async (_filter, update) => ({
    ...session, messages: [...session.messages, ...update.$push.messages.$each], updatedAt: now,
  }));
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('AI should not be called'); });
  const response = { json(payload) { this.payload = payload; } };
  await sendWritingMessage({ params: { id: 'session-id' }, user: { _id: 'learner-id' },
    body: { text: 'Tổng hợp những bài học hôm nay tôi đã học', dayStart: dayStart.toISOString(), dayEnd: dayEnd.toISOString() },
  }, response);
  const recap = response.payload.data.messages.at(-1);
  assert.match(recap.text, /1\. “go” → “went”/u);
  assert.match(recap.text, /2\. “i” → “I”/u);
  assert.equal(recap.needsRewrite, true);
  assert.equal(recap.correctedAnswer, 'I went yesterday.');
  assert.equal(recap.rewriteSourceText, 'I go yesterday');
  assert.equal(fetchMock.mock.callCount(), 0);
});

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
    _id: { toString: () => 'session-id' }, user: 'admin-id', topic: 'travel', subject: 'Weekend trip', revision: 2,
    messages: [{ role: 'assistant', text: 'Where would you travel?' }],
  };
  context.mock.method(WritingSession, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'session-id', user: 'admin-id' });
    return session;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /travel/i);
    assert.match(prompt, /Topic: "Weekend trip"/u);
    assert.match(prompt, /i go to japan yesterday/);
    assert.match(prompt, /Report EVERY distinct error/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        reply: 'Good idea! Please rewrite your sentence using the past tense.',
        isClarification: false,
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
      { reply: 'Let us move on.', isClarification: false, revisionAccepted: true, nextQuestion: 'Where next?', corrections: [], correctedAnswer: '' },
      { reply: 'Let us move on.', isClarification: false, revisionAccepted: false, nextQuestion: 'Where next?', correctedAnswer: 'I went to Japan yesterday.',
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Vẫn cần thì quá khứ.' }] },
      { reply: 'Good revision.', isClarification: false, revisionAccepted: true, nextQuestion: 'What did you enjoy most in Japan?', corrections: [], correctedAnswer: '' },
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

test('writing tutor answers clarification questions and keeps the original revision pending', async (context) => {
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
      { role: 'assistant', text: 'Please rewrite your answer.', needsRewrite: true,
        correctedAnswer: 'I went to Japan yesterday.', rewriteSourceText: 'I go to Japan yesterday',
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Use the past tense.' }] },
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
    assert.match(prompt, /Answer awaiting revision: "I go to Japan yesterday"/);
    assert.match(prompt, /Outstanding corrections: \[\{"original":"go"/);
    const result = [
      { isClarification: true, reply: 'Use went because yesterday refers to the past. Please rewrite your full answer.', revisionAccepted: false, nextQuestion: '', corrections: [], correctedAnswer: '' },
      { isClarification: true, reply: 'Went is the past form of go. Please rewrite your full answer.', revisionAccepted: false, nextQuestion: '', corrections: [], correctedAnswer: '' },
      { isClarification: false, reply: 'Correct.', revisionAccepted: true, nextQuestion: 'What did you enjoy there?', corrections: [], correctedAnswer: '' },
    ][calls++];
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  const request = { params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: 'Tại sao dùng went?' } };
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);
  assert.equal(response.payload.data.messages.at(-1).rewriteSourceText, 'I go to Japan yesterday');
  assert.equal(response.payload.data.messages.at(-1).correctedAnswer, 'I went to Japan yesterday.');
  assert.doesNotMatch(response.payload.data.messages.at(-1).text, /What did you enjoy there/u);

  request.body.text = 'Why use went?';
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, true);

  request.body.text = 'I went to Japan yesterday.';
  await sendWritingMessage(request, response);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, false);
  assert.match(response.payload.data.messages.at(-1).text, /What did you enjoy there\?/u);
});

test('writing tutor reports a missing corrected answer clearly', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(WritingSession, 'findOne', async () => ({
    _id: 'session-id', topic: 'travel', revision: 1,
    messages: [{ role: 'assistant', text: 'Where did you travel?' }],
  }));
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      isClarification: false, reply: 'Please correct this.', revisionAccepted: true,
      nextQuestion: '', correctedAnswer: '',
      corrections: [{ original: 'go', suggestion: 'went', explanation: 'Use the past tense.' }],
    }) }] } }],
  }));
  await assert.rejects(
    sendWritingMessage({ params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: 'I go to Japan yesterday' } }, {}),
    { statusCode: 502, message: 'The tutor found errors but did not provide a complete corrected answer. Please try again.' },
  );
});

test('writing tutor cannot access another user session', async (context) => {
  context.mock.method(WritingSession, 'findOne', async () => null);
  await assert.rejects(sendWritingMessage({ params: { id: 'other-session' }, user: { _id: 'admin-id' }, body: { text: 'Hello' } }, {}), { statusCode: 404 });
});

test('writing chat translates a selected phrase using its own conversation context', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(WritingSession, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'session-id', user: 'user-id' });
    return { messages: [
      { _id: 'first', role: 'user', text: 'I visited the bank yesterday.' },
      { _id: 'second', role: 'assistant', text: 'You meant the river bank. Rewrite your answer.',
        correctedAnswer: 'I visited the river bank yesterday.', corrections: [] },
    ] };
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /"bank"/);
    assert.match(prompt, /river bank/);
    assert.match(prompt, /only the selected text/);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      pronunciation: '/bæŋk/', meaning: 'bờ sông',
    }) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await explainWritingSelection({
    params: { id: 'session-id' }, user: { _id: 'user-id' },
    body: { messageId: 'second', text: 'bank' }, headers: { 'x-native-language': 'vi' },
  }, response);
  assert.deepEqual(response.payload.data, { text: 'bank', pronounce: 'bæŋk', meaning: 'bờ sông' });
});

test('writing chat rejects text outside the owned message before calling AI', async (context) => {
  context.mock.method(WritingSession, 'findOne', async () => ({
    messages: [{ _id: 'first', role: 'user', text: 'I visited the river.' }],
  }));
  context.mock.method(globalThis, 'fetch', async () => { throw new Error('AI should not be called'); });
  const base = { params: { id: 'session-id' }, user: { _id: 'user-id' }, headers: {} };
  await assert.rejects(explainWritingSelection({ ...base, body: { messageId: 'missing', text: 'river' } }, {}), { statusCode: 404 });
  await assert.rejects(explainWritingSelection({ ...base, body: { messageId: 'first', text: 'mountain' } }, {}), { statusCode: 400 });
});
