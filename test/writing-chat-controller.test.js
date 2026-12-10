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
  await createWritingSession({ user: { _id: 'learner-id' }, body: { topic: 'open' } }, response);
  assert.equal(response.payload.data.topic, 'open');
  assert.equal(response.payload.data.subject, '');
  assert.equal(response.payload.data.messages[0].text, 'Hi! Ask me anything you would like to learn about.');
  assert.equal(response.payload.data.messages[0].answerInEnglish, true);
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
  assert.match(recap.text, /Lessons from your corrections/u);
  assert.equal(recap.answerInEnglish, true);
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

test('a standalone greeting invites a writing topic without creating a correction', async (context) => {
  const session = {
    _id: 'session-id', topic: 'open', revision: 0,
    messages: [{ role: 'assistant', text: 'What would you like to talk about today?' }],
  };
  context.mock.method(WritingSession, 'findOne', async () => session);
  context.mock.method(WritingSession, 'findOneAndUpdate', async (_filter, update) => ({
    ...session, messages: [...session.messages, ...update.$push.messages.$each],
  }));
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('AI should not be called'); });
  const response = { json(payload) { this.payload = payload; } };
  await sendWritingMessage({
    params: { id: session._id }, user: { _id: 'learner-id' }, body: { text: 'hello' },
  }, response);
  const reply = response.payload.data.messages.at(-1);
  assert.equal(reply.text, 'Hi! Ask me anything you would like to learn about.');
  assert.deepEqual(reply.corrections, []);
  assert.equal(reply.needsRewrite, false);
  assert.equal(reply.correctedAnswer, '');
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('the tutor answers a general question without grading it or appending a practice question', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const session = {
    _id: 'session-id', topic: 'travel', revision: 0,
    messages: [{ role: 'assistant', text: 'Where did you travel?' }],
  };
  context.mock.method(WritingSession, 'findOne', async () => session);
  context.mock.method(WritingSession, 'findOneAndUpdate', async (_filter, update) => ({
    ...session, messages: [...session.messages, ...update.$push.messages.$each],
  }));
  const tutorReply = 'An itinerary is a plan of places to visit and activities to do during a trip.';
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    const result = calls++ === 0
      ? {
        isWritingSubmission: false,
        isQuestion: true,
        reply: 'Một lịch trình du lịch.',
        revisionAccepted: false,
        nextQuestion: 'Where did you travel?',
        correctedAnswer: 'What does itinerary mean?',
        corrections: [{ original: 'does', suggestion: 'do', explanation: 'Unexpected correction.' }],
      }
      : { reply: tutorReply };
    if (calls === 2) assert.match(prompt, /Answer the learner's question in English only/u);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await sendWritingMessage({
    params: { id: session._id }, user: { _id: 'learner-id' }, body: { text: 'Itinerary nghĩa là gì?' },
  }, response);
  const reply = response.payload.data.messages.at(-1);
  assert.equal(reply.text, tutorReply);
  assert.equal(reply.answerInEnglish, true);
  assert.deepEqual(reply.corrections, []);
  assert.equal(reply.needsRewrite, false);
  assert.equal(reply.correctedAnswer, '');
  assert.equal(calls, 2);
});

test('an English question is corrected before Lisa answers its original subject', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const session = {
    _id: 'session-id', topic: 'open', revision: 0,
    messages: [{ role: 'assistant', text: 'What would you like to talk about today?' }],
  };
  context.mock.method(WritingSession, 'findOne', async () => session);
  context.mock.method(WritingSession, 'findOneAndUpdate', async (_filter, update) => {
    session.messages.push(...update.$push.messages.$each);
    session.revision += 1;
    return session;
  });
  const originalQuestion = 'what is history of Singapore';
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    if (calls === 2 || calls === 4) {
      assert.match(prompt, /Answer the learner's question in English only/u);
      assert.match(prompt, calls === 2
        ? /Original question: "what is history of Singapore"/u
        : /Original question: "When did Singapore become independent\?"/u);
      calls += 1;
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        reply: calls === 3
          ? 'Singapore became independent in 1965 after a period under British rule and a short union with Malaysia.'
          : 'Singapore became independent on 9 August 1965.',
      }) }] } }] });
    }
    assert.match(prompt, /English question addressed to you/u);
    if (calls === 1) assert.match(prompt, /Original question awaiting an answer after revision: "what is history of Singapore"/u);
    const result = [
      {
        isWritingSubmission: true, isQuestion: true,
        reply: 'Singapore became independent in 1965. Please rewrite your whole question.',
        revisionAccepted: true, nextQuestion: '',
        correctedAnswer: 'What is the history of Singapore?',
        corrections: [
          { original: 'what', suggestion: 'What', explanation: 'Capitalize the first word.' },
          { original: 'history', suggestion: 'the history', explanation: 'Add the article.' },
          { original: 'Singapore', suggestion: 'Singapore?', explanation: 'Add a question mark.' },
        ],
      },
      {
        isWritingSubmission: true, isQuestion: true,
        reply: 'Your question is correct.',
        revisionAccepted: true, nextQuestion: '',
        correctedAnswer: '', corrections: [],
      },
      {
        isWritingSubmission: true, isQuestion: true,
        reply: 'Your question is correct.',
        revisionAccepted: true, nextQuestion: '',
        correctedAnswer: '', corrections: [],
      },
    ][calls === 3 ? 2 : calls];
    calls += 1;
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  const request = { params: { id: session._id }, user: { _id: 'learner-id' }, body: { text: originalQuestion } };
  await sendWritingMessage(request, response);
  const correction = response.payload.data.messages.at(-1);
  assert.equal(correction.needsRewrite, true);
  assert.equal(correction.pendingQuestion, originalQuestion);
  assert.doesNotMatch(correction.text, /1965/u);

  request.body.text = 'What is the history of Singapore?';
  await sendWritingMessage(request, response);
  const answer = response.payload.data.messages.at(-1);
  assert.equal(answer.needsRewrite, false);
  assert.equal(answer.pendingQuestion, '');
  assert.equal(answer.answerInEnglish, true);
  assert.match(answer.text, /1965/u);
  request.body.text = 'When did Singapore become independent?';
  await sendWritingMessage(request, response);
  assert.match(response.payload.data.messages.at(-1).text, /9 August 1965/u);
  assert.equal(response.payload.data.messages.at(-1).needsRewrite, false);
  assert.equal(response.payload.data.messages.at(-1).answerInEnglish, true);
  assert.equal(calls, 5);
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
    assert.match(prompt, /Current topic: "Weekend trip"/u);
    assert.match(prompt, /i go to japan yesterday/);
    assert.match(prompt, /Report EVERY distinct error/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        reply: 'Good idea! Please rewrite your sentence using the past tense.',
        isWritingSubmission: true,
        isQuestion: false,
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
  const submission = 'Could you please check this sentence for me? "I go to Japan yesterday"';
  const session = {
    _id: { toString: () => 'session-id' }, topic: 'travel', revision: 1,
    messages: [
      { role: 'assistant', text: 'Where did you travel?' },
      { role: 'user', text: submission },
      { role: 'assistant', text: 'Rewrite your answer.', needsRewrite: true, correctedAnswer: 'I went to Japan yesterday.',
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
      { reply: 'Let us move on.', isWritingSubmission: true, isQuestion: false, revisionAccepted: true, nextQuestion: 'Where next?', corrections: [], correctedAnswer: '' },
      { reply: 'Let us move on.', isWritingSubmission: true, isQuestion: false, revisionAccepted: false, nextQuestion: 'Where next?', correctedAnswer: 'I went to Japan yesterday.',
        corrections: [{ original: 'go', suggestion: 'went', explanation: 'Vẫn cần thì quá khứ.' }] },
      { reply: 'Good revision.', isWritingSubmission: true, isQuestion: false, revisionAccepted: true, nextQuestion: 'What did you enjoy most in Japan?', corrections: [], correctedAnswer: '' },
    ][calls++];
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  const request = { params: { id: 'session-id' }, user: { _id: 'admin-id' }, body: { text: submission } };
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
  assert.equal(response.payload.data.messages.at(-1).text, 'Good revision.');
  assert.equal(response.payload.data.messages.at(-1).answerInEnglish, true);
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
      { isWritingSubmission: false, isQuestion: false, reply: 'Use went because yesterday refers to the past. Please rewrite your full answer.', revisionAccepted: false, nextQuestion: '', corrections: [], correctedAnswer: '' },
      { isWritingSubmission: false, isQuestion: false, reply: 'Went is the past form of go. Please rewrite your full answer.', revisionAccepted: false, nextQuestion: '', corrections: [], correctedAnswer: '' },
      { isWritingSubmission: true, isQuestion: false, reply: 'Correct.', revisionAccepted: true, nextQuestion: 'What did you enjoy there?', corrections: [], correctedAnswer: '' },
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
  assert.equal(response.payload.data.messages.at(-1).text, 'Correct.');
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
      isWritingSubmission: true, isQuestion: false, reply: 'Please correct this.', revisionAccepted: true,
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

test('writing chat labels a selected word using its own conversation context', async (context) => {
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
      pronunciation: '/bæŋk/', senses: [{ partOfSpeech: 'n', meaning: 'bờ sông' }],
    }) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await explainWritingSelection({
    params: { id: 'session-id' }, user: { _id: 'user-id' },
    body: { messageId: 'second', text: 'bank' }, headers: { 'x-native-language': 'vi' },
  }, response);
  assert.deepEqual(response.payload.data, { text: 'bank', pronounce: 'bæŋk', meaning: '(n) bờ sông' });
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
