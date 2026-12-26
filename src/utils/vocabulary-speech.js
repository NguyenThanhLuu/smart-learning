import { createHash } from 'node:crypto';

import { generateShortSpeechAudio } from '../controllers/speech-controller.js';
import { resolveEdgeVoice } from './edge-speech.js';
import { isValidSpeechAudio, MP3_MIME_TYPE } from './speech-audio.js';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export function vocabularySpeechHash(name) {
  return createHash('sha256').update(`en-US:Kore:v1:${String(name || '').trim().toLowerCase().replace(/\s+/gu, ' ')}`).digest('hex');
}

export async function generateVocabularySpeech(vocabulary, voice = 'en-US-AriaNeural') {
  const selectedVoice = resolveEdgeVoice('en-US', voice);
  try {
    const generated = await generateShortSpeechAudio(vocabulary.name, selectedVoice);
    const audio = Buffer.from(generated.audio, 'base64');
    if (generated.mimeType !== MP3_MIME_TYPE || !isValidSpeechAudio(audio, generated.mimeType, MAX_AUDIO_BYTES)) {
      throw new Error('Generated vocabulary audio is invalid.');
    }
    return { audio, mimeType: generated.mimeType };
  } catch (error) {
    console.warn('Vocabulary speech generation failed', { vocabularyId: String(vocabulary._id), errorName: error?.name });
    return null;
  }
}
