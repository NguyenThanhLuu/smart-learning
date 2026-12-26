import { createHash } from 'node:crypto';

import { generateShortSpeechAudio } from '../controllers/speech-controller.js';
import { Vocabulary } from '../models/Vocabulary.js';
import { VocabularySpeech } from '../models/VocabularySpeech.js';
import { EDGE_OUTPUT_FORMAT, resolveEdgeVoice } from './edge-speech.js';
import { isValidSpeechAudio, MP3_MIME_TYPE, WAV_MIME_TYPE } from './speech-audio.js';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export function vocabularySpeechHash(name) {
  return createHash('sha256').update(`en-US:Kore:v1:${String(name || '').trim().toLowerCase().replace(/\s+/gu, ' ')}`).digest('hex');
}

export async function getCachedVocabularySpeech(vocabulary, voice = 'en-US-AriaNeural') {
  const saved = await VocabularySpeech.findOne({
    vocabulary: vocabulary._id,
    user: vocabulary.user,
    textHash: vocabularySpeechHash(vocabulary.name),
  }).select('audio mimeType edgeFormat edgeVoice');
  const audio = saved?.audio ? Buffer.from(saved.audio) : null;
  const mimeType = saved?.mimeType || WAV_MIME_TYPE;
  if (mimeType !== MP3_MIME_TYPE) return null;
  if (mimeType === MP3_MIME_TYPE && saved?.edgeFormat !== EDGE_OUTPUT_FORMAT) return null;
  if (mimeType === MP3_MIME_TYPE && (saved?.edgeVoice || 'en-US-AriaNeural') !== resolveEdgeVoice('en-US', voice)) return null;
  return isValidSpeechAudio(audio, mimeType, MAX_AUDIO_BYTES) ? { audio, mimeType } : null;
}

export async function generateVocabularySpeech(vocabulary, voice = 'en-US-AriaNeural') {
  const selectedVoice = resolveEdgeVoice('en-US', voice);
  const cached = await getCachedVocabularySpeech(vocabulary, selectedVoice);
  if (cached) return cached;

  const textHash = vocabularySpeechHash(vocabulary.name);
  let speech;
  try {
    const generated = await generateShortSpeechAudio(vocabulary.name, selectedVoice);
    const audio = Buffer.from(generated.audio, 'base64');
    if (!isValidSpeechAudio(audio, generated.mimeType, MAX_AUDIO_BYTES)) {
      throw new Error('Generated vocabulary audio is invalid.');
    }
    speech = { audio, mimeType: generated.mimeType };
  } catch (error) {
    console.warn('Vocabulary speech generation failed', { vocabularyId: String(vocabulary._id), errorName: error?.name });
    return null;
  }

  const currentWord = await Vocabulary.findOne({ _id: vocabulary._id, user: vocabulary.user }).select('name');
  if (!currentWord || vocabularySpeechHash(currentWord.name) !== textHash) return null;

  const filter = { vocabulary: vocabulary._id, user: vocabulary.user };
  const update = {
    $set: {
      textHash,
      audio: speech.audio,
      mimeType: speech.mimeType,
      ...(speech.mimeType === MP3_MIME_TYPE ? { edgeFormat: EDGE_OUTPUT_FORMAT } : {}),
      ...(speech.mimeType === MP3_MIME_TYPE ? { edgeVoice: selectedVoice } : {}),
    },
    $unset: {
      status: '', attempts: '', nextAttemptAt: '', leaseUntil: '',
      ...(speech.mimeType === WAV_MIME_TYPE ? { edgeFormat: '', edgeVoice: '' } : {}),
    },
  };
  try {
    await VocabularySpeech.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    await VocabularySpeech.updateOne(filter, update);
  }
  return speech;
}
