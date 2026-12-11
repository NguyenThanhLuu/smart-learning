import { EdgeTTS } from 'node-edge-tts';

import { isValidSpeechAudio, MP3_MIME_TYPE } from './speech-audio.js';

export const EDGE_OUTPUT_FORMAT = 'audio-24khz-96kbitrate-mono-mp3';
const EDGE_VOICES = {
  'en-US': 'en-US-AriaNeural',
  'vi-VN': 'vi-VN-HoaiMyNeural',
};

export async function requestEdgeSpeech({ text, language, timeoutMs, maxBytes, signal }) {
  const tts = new EdgeTTS({
    lang: language,
    voice: EDGE_VOICES[language] || EDGE_VOICES['en-US'],
    outputFormat: EDGE_OUTPUT_FORMAT,
    timeout: timeoutMs,
  });
  const stream = tts.streamAudio(text);
  const chunks = [];
  let byteLength = 0;
  const abort = () => { stream.return().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) throw new Error('Speech request was cancelled.');
    for await (const chunk of stream) {
      if (signal?.aborted) throw new Error('Speech request was cancelled.');
      if (!Buffer.isBuffer(chunk)) continue;
      byteLength += chunk.length;
      if (byteLength > maxBytes) throw new Error('Edge speech audio is too large.');
      chunks.push(chunk);
    }
    const audio = Buffer.concat(chunks, byteLength);
    if (!isValidSpeechAudio(audio, MP3_MIME_TYPE, maxBytes)) {
      throw new Error('Edge speech returned invalid MP3 audio.');
    }
    return { audio: audio.toString('base64'), mimeType: MP3_MIME_TYPE };
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}
