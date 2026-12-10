import { createHash } from 'node:crypto';

import { Vocabulary } from '../models/Vocabulary.js';
import { VocabularySpeech } from '../models/VocabularySpeech.js';
import { generateShortSpeechAudio } from '../controllers/speech-controller.js';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const LEASE_MS = 45_000;
const MAX_BACKOFF_MS = 60 * 60_000;

export function vocabularySpeechHash(name) {
  return createHash('sha256').update(`en-US:Kore:v1:${String(name || '').trim().toLowerCase().replace(/\s+/gu, ' ')}`).digest('hex');
}

export async function enqueueVocabularySpeech(vocabulary) {
  const filter = { vocabulary: vocabulary._id, user: vocabulary.user };
  const textHash = vocabularySpeechHash(vocabulary.name);
  const existing = await VocabularySpeech.findOne(filter).select('textHash');
  if (existing?.textHash === textHash) return;
  try {
    await VocabularySpeech.updateOne({ ...filter, textHash: { $ne: textHash } }, {
      $set: { textHash, status: 'pending', attempts: 0, nextAttemptAt: new Date() },
      $unset: { audio: '', leaseUntil: '' },
    }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

export async function getCachedVocabularySpeech(vocabulary) {
  const filter = {
    vocabulary: vocabulary._id,
    user: vocabulary.user,
    textHash: vocabularySpeechHash(vocabulary.name),
    status: 'ready',
  };
  const saved = await VocabularySpeech.findOne(filter).select('audio');
  if (!saved) return null;
  const audio = saved.audio ? Buffer.from(saved.audio) : null;
  if (audio?.length && audio.length <= MAX_AUDIO_BYTES && audio.toString('ascii', 0, 4) === 'RIFF') return audio;
  await VocabularySpeech.updateOne(filter, {
    $set: { status: 'pending', nextAttemptAt: new Date() },
    $unset: { audio: '' },
  });
  return null;
}

export async function processVocabularySpeech(vocabulary) {
  await enqueueVocabularySpeech(vocabulary);
  const now = new Date();
  const job = await VocabularySpeech.findOneAndUpdate({
    vocabulary: vocabulary._id,
    user: vocabulary.user,
    textHash: vocabularySpeechHash(vocabulary.name),
    $or: [
      { status: { $in: ['pending', 'failed'] }, nextAttemptAt: { $lte: now } },
      { status: 'processing', leaseUntil: { $lte: now } },
    ],
  }, {
    $set: { status: 'processing', leaseUntil: new Date(now.getTime() + LEASE_MS) },
    $inc: { attempts: 1 },
  }, { new: true });
  if (!job) return false;

  try {
    const audio = Buffer.from(await generateShortSpeechAudio(vocabulary.name), 'base64');
    if (!audio.length || audio.length > MAX_AUDIO_BYTES || audio.toString('ascii', 0, 4) !== 'RIFF') {
      throw new Error('Generated vocabulary audio is invalid.');
    }
    const currentWord = await Vocabulary.findOne({ _id: vocabulary._id, user: vocabulary.user }).select('name');
    if (!currentWord || vocabularySpeechHash(currentWord.name) !== job.textHash) return false;
    await VocabularySpeech.updateOne({ _id: job._id, textHash: job.textHash, status: 'processing' }, {
      $set: { audio, status: 'ready' },
      $unset: { leaseUntil: '' },
    });
    return true;
  } catch (error) {
    const backoffMs = Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** Math.min(job.attempts - 1, 6));
    await VocabularySpeech.updateOne({ _id: job._id, textHash: job.textHash, status: 'processing' }, {
      $set: { status: 'failed', nextAttemptAt: new Date(Date.now() + backoffMs) },
      $unset: { leaseUntil: '' },
    });
    console.warn('Vocabulary speech generation failed', { vocabularyId: String(vocabulary._id), errorName: error?.name });
    return error?.statusCode === 429 ? 'quota' : false;
  }
}

export async function backfillVocabularySpeech(limit = 100, maxDurationMs = 210_000) {
  const deadline = Date.now() + maxDurationMs;
  const missing = await Vocabulary.aggregate([
    { $lookup: {
      from: VocabularySpeech.collection.name,
      localField: '_id',
      foreignField: 'vocabulary',
      as: 'speech',
    } },
    { $match: { 'speech.0': { $exists: false } } },
    { $limit: limit },
    { $project: { _id: 1, user: 1, name: 1 } },
  ]);
  for (const vocabulary of missing) await enqueueVocabularySpeech(vocabulary);

  let processed = 0;
  let quotaReached = false;
  while (processed < limit) {
    if (Date.now() + 20_000 >= deadline) break;
    const now = new Date();
    const job = await VocabularySpeech.findOne({
      $or: [
        { status: { $in: ['pending', 'failed'] }, nextAttemptAt: { $lte: now } },
        { status: 'processing', leaseUntil: { $lte: now } },
      ],
    }).sort({ nextAttemptAt: 1 }).select('vocabulary user');
    if (!job) break;
    const vocabulary = await Vocabulary.findOne({ _id: job.vocabulary, user: job.user });
    if (!vocabulary) {
      await VocabularySpeech.deleteOne({ _id: job._id });
      continue;
    }
    const outcome = await processVocabularySpeech(vocabulary);
    processed += 1;
    if (outcome === 'quota') {
      quotaReached = true;
      break;
    }
  }
  return { processed, quotaReached };
}
