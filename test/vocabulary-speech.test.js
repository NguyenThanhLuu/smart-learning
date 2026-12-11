import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { Vocabulary } from '../src/models/Vocabulary.js';
import { VocabularySpeech } from '../src/models/VocabularySpeech.js';
import { generateVocabularySpeech, getCachedVocabularySpeech, vocabularySpeechHash } from '../src/utils/vocabulary-speech.js';

const word = { _id: 'word-1', user: 'user-1', name: 'Hello' };
const audio = Buffer.from('RIFFaudio');

test('the same vocabulary text has one stable audio cache key', () => {
  assert.equal(vocabularySpeechHash(' Hello '), vocabularySpeechHash('hello'));
  assert.notEqual(vocabularySpeechHash('hello'), vocabularySpeechHash('goodbye'));
});

test('saved audio is read only for the current word and its owner', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio }) }));
  try {
    assert.deepEqual(await getCachedVocabularySpeech(word), audio);
    assert.deepEqual(find.mock.calls[0].arguments[0], {
      vocabulary: word._id,
      user: word.user,
      textHash: vocabularySpeechHash(word.name),
    });
  } finally {
    find.mock.restore();
  }
});

test('corrupt or missing audio is ignored', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio: Buffer.from('bad') }) }));
  try {
    assert.equal(await getCachedVocabularySpeech(word), null);
  } finally {
    find.mock.restore();
  }
});

test('a saved AI voice is reused without calling a model', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio }) }));
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected AI call'); });
  try {
    assert.deepEqual(await generateVocabularySpeech(word), audio);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    find.mock.restore();
    fetch.mock.restore();
  }
});

test('new AI audio is saved for the requested word and owner', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  const findAudio = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => null }));
  const findWord = mock.method(Vocabulary, 'findOne', () => ({ select: async () => ({ name: word.name }) }));
  const save = mock.method(VocabularySpeech, 'updateOne', async () => ({}));
  const fetch = mock.method(globalThis, 'fetch', async () => Response.json({
    steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio.toString('base64') }] }],
  }));
  try {
    assert.deepEqual(await generateVocabularySpeech(word), audio);
    assert.deepEqual(findWord.mock.calls[0].arguments[0], { _id: word._id, user: word.user });
    const [filter, update, options] = save.mock.calls[0].arguments;
    assert.deepEqual(filter, { vocabulary: word._id, user: word.user });
    assert.equal(update.$set.textHash, vocabularySpeechHash(word.name));
    assert.deepEqual(update.$set.audio, audio);
    assert.equal(options.upsert, true);
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    findAudio.mock.restore();
    findWord.mock.restore();
    save.mock.restore();
    fetch.mock.restore();
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
