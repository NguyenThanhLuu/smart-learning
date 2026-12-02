import { Article } from '../models/Article.js';
import { ApiError } from '../utils/api-error.js';

export async function generateSpeech(request, response) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new ApiError(503, 'AI speech is not configured.');
  const model = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-tts';
  let upstream;
  try {
    upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content: [{
          type: 'text',
          text: request.body.text,
          annotations: [{ type: 'speech_metadata', style: 'Clear General American English pronunciation, warm female voice, natural teaching pace.' }],
        }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: 'Kore' }] },
      }),
      signal: request.signal
        ? AbortSignal.any([request.signal, AbortSignal.timeout(45_000)])
        : AbortSignal.timeout(45_000),
    });
  } catch {
    throw new ApiError(502, 'AI speech is temporarily unavailable.');
  }
  if (!upstream.ok) {
    console.warn('AI speech request failed', { model, httpStatus: upstream.status });
    throw new ApiError(upstream.status === 429 ? 429 : 502, 'AI speech is temporarily unavailable.');
  }
  let audio;
  try {
    const payload = await upstream.json();
    audio = payload.steps?.flatMap((step) => step.type === 'model_output' ? step.content || [] : [])
      .findLast((part) => part.type === 'audio' && part.data)?.data;
  } catch {
    throw new ApiError(502, 'AI returned invalid audio.');
  }
  if (!audio || !Buffer.from(audio, 'base64').subarray(0, 4).equals(Buffer.from('RIFF'))) {
    throw new ApiError(502, 'AI returned invalid audio.');
  }
  response.json({ data: { audio, mimeType: 'audio/wav' } });
}

export async function generateArticleSpeech(request, response) {
  const article = await Article.findOne({ _id: request.params.id, user: request.user._id });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const source = article.content.replace(/\s+/gu, ' ');
  const selection = request.body.text.replace(/\s+/gu, ' ');
  if (!source.includes(selection)) {
    throw new ApiError(400, 'The spoken text must belong to this article.');
  }
  return generateSpeech(request, response);
}
