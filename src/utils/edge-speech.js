import { EdgeTTS } from 'node-edge-tts';

import { isValidSpeechAudio, MP3_MIME_TYPE } from './speech-audio.js';

export const EDGE_OUTPUT_FORMAT = 'audio-24khz-96kbitrate-mono-mp3';
export const EDGE_VOICES = {
  'en-US': ['en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-ChristopherNeural'],
  'vi-VN': ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural'],
  'es-ES': ['es-ES-ElviraNeural'],
  'fr-FR': ['fr-FR-DeniseNeural'],
  'de-DE': ['de-DE-KatjaNeural'],
  'pt-BR': ['pt-BR-FranciscaNeural'],
  'ja-JP': ['ja-JP-NanamiNeural'],
  'ko-KR': ['ko-KR-SunHiNeural'],
  'zh-CN': ['zh-CN-XiaoxiaoNeural'],
  'th-TH': ['th-TH-PremwadeeNeural'],
  'id-ID': ['id-ID-GadisNeural'],
  'ar-SA': ['ar-SA-ZariyahNeural'],
  'hi-IN': ['hi-IN-SwaraNeural'],
};

export function resolveEdgeVoice(language, voice) {
  const choices = EDGE_VOICES[language] || EDGE_VOICES['en-US'];
  return choices.includes(voice) ? voice : choices[0];
}

export async function requestEdgeSpeech({ text, language, voice, timeoutMs, maxBytes, signal }) {
  const tts = new EdgeTTS({
    lang: language,
    voice: resolveEdgeVoice(language, voice),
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
