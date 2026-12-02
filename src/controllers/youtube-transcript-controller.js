import {
  YoutubeTranscript,
  YoutubeTranscriptDisabledError,
  YoutubeTranscriptNotAvailableError,
  YoutubeTranscriptNotAvailableLanguageError,
  YoutubeTranscriptTooManyRequestError,
  YoutubeTranscriptVideoUnavailableError,
} from 'youtube-transcript';

import { ApiError } from '../utils/api-error.js';
import { fetchYouTubeResource } from '../utils/youtube-fetch.js';
import { formatYouTubeTranscript, getYouTubeVideoId } from '../utils/youtube-transcript.js';

async function fetchEnglishCaptions(videoId) {
  const signal = AbortSignal.timeout(25_000);
  const fetchWithTimeout = (url, options) => fetchYouTubeResource(url, { ...options, signal });

  for (const lang of ['en', 'en-US', 'en-GB']) {
    try {
      return await YoutubeTranscript.fetchTranscript(videoId, {
        lang,
        fetch: fetchWithTimeout,
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof YoutubeTranscriptNotAvailableLanguageError) continue;
      if (error instanceof YoutubeTranscriptVideoUnavailableError) {
        throw new ApiError(404, 'This YouTube video is unavailable.');
      }
      if (error instanceof YoutubeTranscriptDisabledError || error instanceof YoutubeTranscriptNotAvailableError) {
        throw new ApiError(422, 'This video has no English subtitles.');
      }
      if (error instanceof YoutubeTranscriptTooManyRequestError) {
        throw new ApiError(503, 'YouTube is temporarily limiting transcript requests. Please try again later.');
      }
      throw new ApiError(502, 'The YouTube transcript could not be loaded. Please try again.');
    }
  }

  throw new ApiError(422, 'This video has no English subtitles.');
}

async function getVideoTitle(videoId) {
  const url = new URL('https://www.youtube.com/oembed');
  url.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set('format', 'json');

  try {
    const response = await fetchYouTubeResource(url, { signal: AbortSignal.timeout(5_000) });
    if (response.ok) {
      const { title } = await response.json();
      if (typeof title === 'string' && title.trim()) return title.trim().slice(0, 500);
    }
  } catch {
    // Keep a usable title when YouTube does not return metadata.
  }
  return `YouTube video ${videoId}`;
}

export async function getYouTubeTranscript(request, response) {
  const videoId = getYouTubeVideoId(request.body.url);
  const captions = await fetchEnglishCaptions(videoId);
  const content = formatYouTubeTranscript(captions);
  const title = await getVideoTitle(videoId);
  response.json({ data: { title, content } });
}
