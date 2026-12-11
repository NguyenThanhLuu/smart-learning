import { createHash } from 'node:crypto';

import { generateShortSpeechAudio } from '../controllers/speech-controller.js';
import { Vocabulary } from '../models/Vocabulary.js';
import { VocabularySpeech } from '../models/VocabularySpeech.js';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export function vocabularySpeechHash(name) {
  return createHash('sha256').update(`en-US:Kore:v1:${String(name || '').trim().toLowerCase().replace(/\s+/gu, ' ')}`).digest('hex');
}

function validAudio(audio) {
  return audio?.length > 0 && audio.length <= MAX_AUDIO_BYTES && audio.toString('ascii', 0, 4) === 'RIFF';
}

export async function getCachedVocabularySpeech(vocabulary) {
  const saved = await VocabularySpeech.findOne({
    vocabulary: vocabulary._id,
    user: vocabulary.user,
    textHash: vocabularySpeechHash(vocabulary.name),
  }).select('audio');
  const audio = saved?.audio ? Buffer.from(saved.audio) : null;
  return validAudio(audio) ? audio : null;
}

export async function generateVocabularySpeech(vocabulary) {
  const cached = await getCachedVocabularySpeech(vocabulary);
  if (cached) return cached;

  const textHash = vocabularySpeechHash(vocabulary.name);
  let audio;
  try {
    audio = Buffer.from(await generateShortSpeechAudio(vocabulary.name), 'base64');
    if (!validAudio(audio)) throw new Error('Generated vocabulary audio is invalid.');
  } catch (error) {
    console.warn('Vocabulary speech generation failed', { vocabularyId: String(vocabulary._id), errorName: error?.name });
    return null;
  }

  const currentWord = await Vocabulary.findOne({ _id: vocabulary._id, user: vocabulary.user }).select('name');
  if (!currentWord || vocabularySpeechHash(currentWord.name) !== textHash) return null;

  const filter = { vocabulary: vocabulary._id, user: vocabulary.user };
  const update = {
    $set: { textHash, audio },
    $unset: { status: '', attempts: '', nextAttemptAt: '', leaseUntil: '' },
  };
  try {
    await VocabularySpeech.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    await VocabularySpeech.updateOne(filter, update);
  }
  return audio;
}
