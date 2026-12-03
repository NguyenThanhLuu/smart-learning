const TIMELINE_MARKER = /(^|\n)[ \t]*\d{1,3}:(?:[0-5]\d:)?[0-5]\d[ \t]*(?:(?:\d+[ \t]+(?:hours?|minutes?|seconds?|giờ|phút|giây),?[ \t]*){1,3})?(?:>>[ \t]*)*/giu;

export function articleContainsNarrationText(content, text) {
  const source = content.replace(/\r\n?/gu, '\n')
    .replace(TIMELINE_MARKER, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return source.includes(text.replace(/\s+/gu, ' ').trim());
}
