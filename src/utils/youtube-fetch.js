import { fetch as undiciFetch, ProxyAgent } from 'undici';

import { ApiError } from './api-error.js';

let activeProxyUrl;
let activeProxyAgent;

function getProxyAgent() {
  const proxyUrl = process.env.YOUTUBE_PROXY_URL?.trim();
  if (!proxyUrl) return null;
  if (proxyUrl === activeProxyUrl) return activeProxyAgent;

  try {
    const parsedUrl = new URL(proxyUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('Unsupported proxy protocol.');
    }
    activeProxyAgent = new ProxyAgent(proxyUrl);
    activeProxyUrl = proxyUrl;
    return activeProxyAgent;
  } catch {
    throw new ApiError(503, 'The YouTube proxy configuration is invalid.');
  }
}

export async function fetchYouTubeResource(url, options = {}) {
  const proxyAgent = getProxyAgent();
  if (!proxyAgent) return fetch(url, options);

  try {
    const response = await undiciFetch(url, { ...options, dispatcher: proxyAgent });
    if (response.status === 407) {
      throw new ApiError(503, 'YouTube proxy authentication failed.');
    }
    if (response.status === 403 || response.status === 429) {
      throw new ApiError(503, 'YouTube rejected the proxy request. Please try again later.');
    }
    if (!response.ok) {
      throw new ApiError(503, 'The YouTube proxy request failed. Please try again later.');
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'The YouTube proxy could not reach YouTube. Please try again later.');
  }
}
