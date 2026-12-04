import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDailyWritingSummary, getWritingDayBounds, isDailyWritingSummaryRequest } from '../src/utils/daily-writing-summary.js';

test('recognizes a request to summarize today without treating ordinary writing as a command', () => {
  assert.equal(isDailyWritingSummaryRequest('Tổng hợp những bài học hôm nay tôi đã học'), true);
  assert.equal(isDailyWritingSummaryRequest('Hãy tóm tắt các lỗi sai hôm nay'), true);
  assert.equal(isDailyWritingSummaryRequest('Summarize the lessons I learned today'), true);
  assert.equal(isDailyWritingSummaryRequest('I learned a new word today.'), false);
});

test('accepts the learner local calendar day including a daylight saving day', () => {
  const bounds = getWritingDayBounds({
    dayStart: '2026-03-08T05:00:00.000Z',
    dayEnd: '2026-03-09T04:00:00.000Z',
  }, new Date('2026-03-08T18:00:00.000Z'));
  assert.equal(bounds.start.toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(bounds.end.toISOString(), '2026-03-09T04:00:00.000Z');
});

test('numbers distinct corrections across writing topics and excludes yesterday', () => {
  const start = new Date('2026-12-03T17:00:00.000Z');
  const end = new Date('2026-12-04T17:00:00.000Z');
  const today = new Date('2026-12-04T08:00:00.000Z');
  const yesterday = new Date('2026-12-03T08:00:00.000Z');
  const sessions = [
    { topic: 'travel', messages: [
      { role: 'user', text: 'I go to Japan yesterday', createdAt: today },
      { role: 'assistant', createdAt: today, correctedAnswer: 'I went to Japan yesterday.', corrections: [
        { original: 'go', suggestion: 'went', explanation: 'Dùng quá khứ đơn.' },
      ] },
      { role: 'assistant', createdAt: yesterday, corrections: [
        { original: 'am', suggestion: 'was', explanation: 'Lỗi hôm trước.' },
      ] },
    ] },
    { topic: 'work-study', messages: [
      { role: 'user', text: 'i study English', createdAt: today },
      { role: 'assistant', createdAt: today, correctedAnswer: 'I study English.', corrections: [
        { original: 'i', suggestion: 'I', explanation: 'Viết hoa đại từ I.' },
        { original: 'go', suggestion: 'went', explanation: 'Dùng quá khứ đơn.' },
      ] },
    ] },
  ];
  const summary = buildDailyWritingSummary(sessions, { start, end });
  assert.match(summary, /2 lượt/u);
  assert.match(summary, /1\. “go” → “went”/u);
  assert.match(summary, /2\. “i” → “I”/u);
  assert.match(summary, /I went to Japan yesterday\./u);
  assert.doesNotMatch(summary, /Lỗi hôm trước/u);
});

test('explains clearly when no corrections were recorded today', () => {
  const start = new Date('2026-12-03T17:00:00.000Z');
  const end = new Date('2026-12-04T17:00:00.000Z');
  const summary = buildDailyWritingSummary([], { start, end });
  assert.match(summary, /chưa có lượt luyện viết/u);
  assert.match(summary, /Chưa có lỗi nào/u);
});

test('long recaps fit in a saved tutor message and disclose omitted lessons', () => {
  const start = new Date('2026-12-03T17:00:00.000Z');
  const end = new Date('2026-12-04T17:00:00.000Z');
  const corrections = Array.from({ length: 70 }, (_, index) => ({
    original: `mistake ${index}`,
    suggestion: `correction ${index}`,
    explanation: 'Giải thích chi tiết '.repeat(18),
  }));
  const summary = buildDailyWritingSummary([{ topic: 'open', messages: [
    { role: 'assistant', createdAt: new Date('2026-12-04T08:00:00.000Z'), corrections },
  ] }], { start, end });
  assert.ok(summary.length < 12_000);
  assert.match(summary, /Còn \d+ lỗi khác/u);
});
