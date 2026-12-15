import { ApiError } from './api-error.js';

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/u;
const MAX_TRANSCRIPT_LENGTH = 2_000_000;

export function getYouTubeVideoId(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError(400, 'Enter a valid YouTube video URL.');
  }

  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new ApiError(400, 'Enter a valid YouTube video URL.');
  }

  const host = url.hostname.toLowerCase();
  const isYouTube = ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host);
  const isShortLink = ['youtu.be', 'www.youtu.be'].includes(host);
  const pathParts = url.pathname.split('/').filter(Boolean);
  const videoId = isShortLink
    ? pathParts[0]
    : isYouTube && url.pathname === '/watch'
      ? url.searchParams.get('v')
      : isYouTube && ['shorts', 'embed', 'live'].includes(pathParts[0])
        ? pathParts[1]
        : null;

  if (!VIDEO_ID_PATTERN.test(videoId || '')) {
    throw new ApiError(400, 'Enter a valid YouTube video URL.');
  }

  return videoId;
}

function formatTimestamp(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = String(seconds % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${remainingSeconds}`
    : `${minutes}:${remainingSeconds}`;
}

export function formatYouTubeTranscript(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ApiError(422, 'This video has no English subtitles.');
  }

  const lines = [];

  for (const entry of entries) {
    const seconds = Math.floor(entry.offset / 1000);
    const text = typeof entry.text === 'string'
      ? entry.text.replace(/\s+/gu, ' ').trim().replace(/^(?:>>\s*)+/u, '').trim()
      : '';
    if (!Number.isFinite(seconds) || seconds < 0 || !text) continue;

    const timestamp = formatTimestamp(seconds);
    if (lines.length > 0 && lines.at(-1).timestamp === timestamp) {
      lines.at(-1).text += ' ' + text;
    } else {
      lines.push({ timestamp, text });
    }
  }

  const content = lines.map(({ timestamp, text }) => `${timestamp}\t${text}`).join('\n');
  if (!content) throw new ApiError(422, 'This video has no English subtitles.');
  if (content.length > MAX_TRANSCRIPT_LENGTH) {
    throw new ApiError(413, 'This transcript is too long to import.');
  }
  return content;
}

export function needsTranscriptPunctuation(content) {
  const text = content.split('\n').map((line) => line.split('\t').slice(1).join('\t')).join(' ');
  const words = text.trim().split(/\s+/u).filter(Boolean).length;
  const marks = (text.match(/[.,!?;:](?=\s|$)/gu) || []).length;
  return words >= 2 && marks < Math.max(1, Math.floor(words / 30));
}
