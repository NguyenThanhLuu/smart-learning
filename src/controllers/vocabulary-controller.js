import { Vocabulary } from '../models/Vocabulary.js';
import { VocabularySpeech } from '../models/VocabularySpeech.js';
import { ApiError } from '../utils/api-error.js';
import { serializeVocabulary } from '../utils/serializers.js';
import { generateVocabularySpeech, getCachedVocabularySpeech, vocabularySpeechHash } from '../utils/vocabulary-speech.js';
import { resolveEdgeVoice } from '../utils/edge-speech.js';

export async function listVocabulary(request, response) {
  const vocabulary = await Vocabulary.find({ user: request.user._id }).sort({
    createdAt: -1,
  });

  response.json({ data: vocabulary.map(serializeVocabulary) });
}

export async function findVocabularyByName(request, response) {
  const name = request.query.name?.trim().toLowerCase();

  if (!name) {
    throw new ApiError(400, 'Vocabulary name is required.');
  }

  const vocabulary = await Vocabulary.findOne({
    name,
    user: request.user._id,
  });

  if (!vocabulary) {
    throw new ApiError(404, 'Vocabulary not found!');
  }

  response.json({ data: serializeVocabulary(vocabulary) });
}

export async function createVocabulary(request, response) {
  const vocabulary = await Vocabulary.create({
    name: request.body?.name,
    pronounce: request.body?.pronounce || '...',
    meaning: request.body?.meaning,
    timesReviewed: request.body?.timesReviewed ?? 0,
    reviewDate: request.body?.reviewDate,
    user: request.user._id,
  });

  response.status(201).json({ data: serializeVocabulary(vocabulary) });
}

export async function updateVocabulary(request, response) {
  const updates = request.body.name
    ? {
        name: request.body.name.toLowerCase(),
        pronounce: request.body.pronounce,
        meaning: request.body.meaning,
      }
    : {
        reviewDate: request.body.reviewDate,
        timesReviewed: request.body.timesReviewed,
        lastReviewedAt: new Date(),
      };

  const vocabulary = await Vocabulary.findOneAndUpdate(
    { _id: request.params.id, user: request.user._id },
    updates,
    { returnDocument: 'after', runValidators: true }
  );

  if (!vocabulary) {
    throw new ApiError(404, 'Vocabulary could not be updated.');
  }

  if (request.body.name) {
    await VocabularySpeech.deleteOne({
      vocabulary: vocabulary._id,
      user: request.user._id,
      textHash: { $ne: vocabularySpeechHash(vocabulary.name) },
    });
  }

  response.json({ data: serializeVocabulary(vocabulary) });
}

export async function deleteVocabulary(request, response) {
  const vocabulary = await Vocabulary.findOneAndDelete({
    _id: request.params.id,
    user: request.user._id,
  });

  if (!vocabulary) {
    throw new ApiError(404, 'Vocabulary could not be deleted.');
  }

  await VocabularySpeech.deleteOne({ vocabulary: vocabulary._id, user: request.user._id });

  response.json({ data: { id: vocabulary.id } });
}

export async function getVocabularySpeech(request, response) {
  const vocabulary = await Vocabulary.findOne({ _id: request.params.id, user: request.user._id });
  if (!vocabulary) throw new ApiError(404, 'Vocabulary could not be loaded.');
  response.setHeader('Cache-Control', 'private, no-store');
  if (typeof request.query.text === 'string' && vocabularySpeechHash(request.query.text) !== vocabularySpeechHash(vocabulary.name)) {
    return response.status(204).end();
  }
  const voice = resolveEdgeVoice('en-US', request.query.voice || request.user.learningPreferences?.edgeEnglishVoice);
  const speech = await getCachedVocabularySpeech(vocabulary, voice);
  if (!speech) return response.status(204).end();
  response.type(speech.mimeType).send(speech.audio);
}

export async function createVocabularySpeech(request, response) {
  const vocabulary = await Vocabulary.findOne({ _id: request.params.id, user: request.user._id });
  if (!vocabulary) throw new ApiError(404, 'Vocabulary could not be loaded.');
  response.setHeader('Cache-Control', 'private, no-store');
  if (typeof request.body?.text === 'string' && vocabularySpeechHash(request.body.text) !== vocabularySpeechHash(vocabulary.name)) {
    return response.status(204).end();
  }
  const voice = resolveEdgeVoice('en-US', request.body?.voice || request.user.learningPreferences?.edgeEnglishVoice);
  const speech = await generateVocabularySpeech(vocabulary, voice);
  if (!speech) return response.status(204).end();
  response.type(speech.mimeType).send(speech.audio);
}
