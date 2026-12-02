import { ApiError } from './api-error.js';

const BASE_URL = 'https://api.supadata.ai/v1/';
const TRANSCRIPT_TIMEOUT_MS = 25_000;

function getApiKey() {
  const apiKey = process.env.SUPADATA_API_KEY?.trim();
  if (!apiKey) throw new ApiError(503, 'The YouTube subtitle service is not configured.');
  return apiKey;
}

async function requestSupadata(path, parameters, timeoutMs) {
  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);

  let response;
  try {
    response = await fetch(url, {
      headers: { 'x-api-key': getApiKey() },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'The YouTube subtitle service could not be reached. Please try again.');
  }

  if (response.status === 206) throw new ApiError(422, 'This video has no English subtitles.');
  if (response.status === 401) throw new ApiError(503, 'The YouTube subtitle service API key is invalid.');
  if (response.status === 402 || response.status === 429) {
    throw new ApiError(503, 'The YouTube subtitle service has reached its usage limit. Please try again later.');
  }
  if (response.status === 403 || response.status === 404) {
    throw new ApiError(404, 'This YouTube video is unavailable.');
  }
  if (!response.ok) throw new ApiError(502, 'The YouTube subtitles could not be loaded. Please try again.');

  try {
    return { status: response.status, data: await response.json() };
  } catch {
    throw new ApiError(502, 'The YouTube subtitle service returned an invalid response.');
  }
}

export async function fetchSupadataTranscript(videoId) {
  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const deadline = Date.now() + TRANSCRIPT_TIMEOUT_MS;
  let result = await requestSupadata('transcript', {
    url: videoUrl,
    lang: 'en',
    mode: 'native',
  }, TRANSCRIPT_TIMEOUT_MS);

  while (result.status === 202) {
    const jobId = result.data?.jobId;
    if (typeof jobId !== 'string' || !/^[\w-]{1,100}$/u.test(jobId)) {
      throw new ApiError(502, 'The YouTube subtitle service returned an invalid job.');
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs < 2_000) {
      throw new ApiError(503, 'The YouTube subtitles are still processing. Please try again shortly.');
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    result = await requestSupadata(`transcript/${jobId}`, {}, Math.min(remainingMs - 1_000, 5_000));
    if (result.data?.status === 'failed') {
      throw new ApiError(502, 'The YouTube subtitles could not be loaded. Please try again.');
    }
    if (result.data?.status === 'queued' || result.data?.status === 'active') {
      result = { status: 202, data: { jobId } };
    }
  }

  const { content, lang } = result.data ?? {};
  if (typeof lang === 'string' && !/^en(?:-|$)/iu.test(lang)) {
    throw new ApiError(422, 'This video has no English subtitles.');
  }
  if (!Array.isArray(content)) {
    throw new ApiError(502, 'The YouTube subtitle service returned an invalid transcript.');
  }
  return content;
}

export async function fetchSupadataTitle(videoId) {
  const { data } = await requestSupadata('metadata', {
    url: `https://www.youtube.com/watch?v=${videoId}`,
  }, 5_000);
  return typeof data?.title === 'string' && data.title.trim()
    ? data.title.trim().slice(0, 500)
    : `YouTube video ${videoId}`;
}
