import { ApiError } from './api-error.js';
import { getWritingTopic } from './writing-topics.js';

export function isDailyWritingSummaryRequest(text) {
  const normalized = text.toLocaleLowerCase('vi').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/đ/gu, 'd')
    .replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/gu, ' ').trim();
  const vietnamese = /\b(?:tong hop|tom tat|liet ke|nhac lai)\b/u.test(normalized)
    && /\bhom nay\b/u.test(normalized)
    && /\b(?:bai hoc|loi sai|da hoc|hoc duoc)\b/u.test(normalized);
  const english = /\b(?:summarize|summarise|summary|recap|review)\b/u.test(normalized)
    && /\btoday\b/u.test(normalized)
    && /\b(?:learned|learnt|lessons|mistakes|writing)\b/u.test(normalized);
  return vietnamese || english;
}

export function getWritingDayBounds(body, now = new Date()) {
  if (Boolean(body.dayStart) !== Boolean(body.dayEnd)) {
    throw new ApiError(400, 'The local day could not be determined. Please refresh and try again.');
  }
  if (!body.dayStart || !body.dayEnd) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return { start, end: new Date(start.getTime() + 86_400_000) };
  }
  const start = new Date(body.dayStart);
  const end = new Date(body.dayEnd);
  const duration = end.getTime() - start.getTime();
  if (!Number.isFinite(duration) || duration < 22 * 3_600_000 || duration > 26 * 3_600_000) {
    throw new ApiError(400, 'The local day could not be determined. Please refresh and try again.');
  }
  return { start, end };
}

function withinDay(createdAt, start, end) {
  const value = new Date(createdAt).getTime();
  return Number.isFinite(value) && value >= start.getTime() && value < end.getTime();
}

function compact(value, maxLength) {
  return String(value || '').replace(/\s+/gu, ' ').trim().slice(0, maxLength);
}

export function buildDailyWritingSummary(sessions, { start, end }, languageCode = 'vi') {
  const topics = new Set();
  const lessons = new Map();
  const correctedSentences = new Set();
  let practiceCount = 0;

  for (const session of sessions) {
    let practicedInSession = false;
    for (const message of session.messages || []) {
      if (!withinDay(message.createdAt, start, end)) continue;
      if (message.role === 'user' && !isDailyWritingSummaryRequest(message.text || '')) {
        practiceCount += 1;
        practicedInSession = true;
      }
      if (message.role !== 'assistant' || !Array.isArray(message.corrections)) continue;
      for (const correction of message.corrections) {
        const original = compact(correction.original, 180);
        const suggestion = compact(correction.suggestion, 180);
        const explanation = compact(correction.explanation, 300);
        if (!original || !suggestion || !explanation) continue;
        const key = `${original.toLocaleLowerCase()}\u0000${suggestion.toLocaleLowerCase()}`;
        if (!lessons.has(key)) lessons.set(key, { original, suggestion, explanation });
      }
      if (message.correctedAnswer) correctedSentences.add(compact(message.correctedAnswer, 350));
    }
    if (practicedInSession) topics.add(getWritingTopic(session.topic)?.title || session.topic);
  }

  const isVietnamese = languageCode === 'vi';
  const topicList = [...topics].join(', ');
  const lines = isVietnamese
    ? [practiceCount ? `Hôm nay bạn đã trao đổi ${practiceCount} lượt${topicList ? ` trong chủ đề ${topicList}` : ''}.` : 'Hôm nay chưa có lượt luyện viết nào được lưu.']
    : [practiceCount ? `Today you exchanged ${practiceCount} messages${topicList ? ` in ${topicList}` : ''}.` : 'No writing practice has been saved today.'];
  if (!lessons.size) {
    lines.push(isVietnamese ? 'Chưa có lỗi nào được ghi nhận để tổng kết thành bài học.' : 'No corrections were recorded for a lesson summary.');
    return lines.join('\n');
  }

  lines.push('', isVietnamese ? 'Những bài học từ lỗi đã sửa:' : 'Lessons from your corrections:');
  const lessonItems = [...lessons.values()];
  let displayedLessons = 0;
  for (const lesson of lessonItems) {
    const heading = `${displayedLessons + 1}. “${lesson.original}” → “${lesson.suggestion}”`;
    if (lines.join('\n').length + heading.length + lesson.explanation.length > 9_500) break;
    lines.push(heading, `   ${lesson.explanation}`);
    displayedLessons += 1;
  }
  if (displayedLessons < lessonItems.length) {
    lines.push(isVietnamese
      ? `Còn ${lessonItems.length - displayedLessons} lỗi khác trong hôm nay; hãy hỏi về một chủ đề cụ thể để xem tiếp.`
      : `${lessonItems.length - displayedLessons} more corrections were recorded today; ask about a specific topic to review them.`);
  }
  if (correctedSentences.size) {
    lines.push('', isVietnamese ? 'Câu hoàn chỉnh tham khảo:' : 'Complete corrected sentences:');
    let displayedSentences = 0;
    for (const sentence of correctedSentences) {
      if (lines.join('\n').length + sentence.length > 11_000) break;
      lines.push(`• ${sentence}`);
      displayedSentences += 1;
    }
    if (displayedSentences < correctedSentences.size) lines.push(isVietnamese
      ? `Còn ${correctedSentences.size - displayedSentences} câu tham khảo chưa hiển thị.`
      : `${correctedSentences.size - displayedSentences} more corrected sentences are not shown.`);
  }
  return lines.join('\n');
}
