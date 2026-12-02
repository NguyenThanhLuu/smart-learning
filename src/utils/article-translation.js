const MAX_CHUNK_LENGTH = 6_000;
const TIMESTAMP_PREFIX = /^\d{1,3}:\d{2}(?::\d{2})?(?:\t|\s+|$)/u;
const DURATION_PREFIX = /^\d+\s+(?:hours?|minutes?|seconds?|giờ|phút|giây)(?:,?\s+\d+\s+(?:hours?|minutes?|seconds?|giờ|phút|giây))*\s*/iu;

export function getPlainArticleText(content) {
  return content
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!TIMESTAMP_PREFIX.test(trimmed)) return trimmed;
      return trimmed
        .replace(TIMESTAMP_PREFIX, '')
        .replace(DURATION_PREFIX, '')
        .replace(/^(?:>>\s*)+/u, '')
        .trim();
    })
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function getTranslationChunks(content) {
  let remaining = getPlainArticleText(content);
  const chunks = [];

  while (remaining) {
    if (remaining.length <= MAX_CHUNK_LENGTH) {
      chunks.push(remaining);
      break;
    }

    const window = remaining.slice(0, MAX_CHUNK_LENGTH + 1);
    const sentenceEnds = [...window.matchAll(/[.!?]\s+/gu)];
    const sentenceBreak = sentenceEnds.at(-1)?.index + 1 || 0;
    const wordBreak = window.lastIndexOf(' ');
    const splitAt = sentenceBreak >= MAX_CHUNK_LENGTH / 2
      ? sentenceBreak
      : wordBreak > 0 ? wordBreak : MAX_CHUNK_LENGTH;
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trimStart();
  }

  return chunks;
}
