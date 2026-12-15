import { fetchSupadataTitle, fetchSupadataTranscript } from '../utils/supadata.js';
import { formatYouTubeTranscript, getYouTubeVideoId, needsTranscriptPunctuation } from '../utils/youtube-transcript.js';

export async function getYouTubeTranscript(request, response) {
  const videoId = getYouTubeVideoId(request.body.url);
  const captions = await fetchSupadataTranscript(videoId);
  const content = formatYouTubeTranscript(captions);

  // The free Supadata plan permits one request per second.
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  let title = `YouTube video ${videoId}`;
  try {
    title = await fetchSupadataTitle(videoId);
  } catch {
    // The transcript can still be reviewed and saved if metadata is unavailable.
  }

  response.json({ data: { title, content, needsPunctuation: needsTranscriptPunctuation(content) } });
}
