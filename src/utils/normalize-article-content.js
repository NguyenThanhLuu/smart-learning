const MAX_WORDS_PER_SEGMENT = 100;
const TIMESTAMP_LINE = /^[\t ]*(\d{1,3}:(?:[0-5]\d:)?[0-5]\d)([^\r\n]*)/gm;
const CLOCK_SUFFIX = /^[\t ]*[ap]\.?m\b/i;
const COPIED_DURATION =
  /^[\t ]*\d+\s+(?:hours?|minutes?|seconds?|giờ|phút|giây)/iu;

function hasTranscriptTimestamps(content) {
  let candidateCount = 0;

  for (const [, timestamp, remainder] of content.matchAll(TIMESTAMP_LINE)) {
    if (CLOCK_SUFFIX.test(remainder)) continue;
    if (COPIED_DURATION.test(remainder)) return true;
    if (/^[\d:]/u.test(remainder)) continue;
    if (
      !remainder.trim() ||
      remainder.startsWith('\t') ||
      /^\p{Lu}/u.test(remainder) ||
      /^0+:[0-5]\d$/u.test(timestamp)
    ) {
      return true;
    }
    candidateCount += 1;
    if (candidateCount === 2) return true;
  }

  return false;
}

function formatTimestamp(segmentIndex) {
  const hours = Math.floor(segmentIndex / 3600);
  const minutes = Math.floor((segmentIndex % 3600) / 60);
  const seconds = String(segmentIndex % 60).padStart(2, '0');

  if (hours > 0) {
    return hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds;
  }
  return minutes + ':' + seconds;
}

export function normalizeArticleContent(content) {
  const text = content.trim();
  if (!text || hasTranscriptTimestamps(text)) return text;

  const words = text.split(/\s+/u);
  const segments = [];

  for (let index = 0; index < words.length; index += MAX_WORDS_PER_SEGMENT) {
    const timestamp = formatTimestamp(segments.length);
    const segment = words.slice(index, index + MAX_WORDS_PER_SEGMENT).join(' ');
    // A tab separates generated markers from clock times in the text.
    segments.push(timestamp + '\t' + segment);
  }

  return segments.join('\n');
}
