import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { VocabularySpeech } from '../src/models/VocabularySpeech.js';
import { enqueueVocabularySpeech, getCachedVocabularySpeech, vocabularySpeechHash } from '../src/utils/vocabulary-speech.js';

const word = { _id: 'word-1', user: 'user-1', name: 'Hello' };

test('the same vocabulary text has one stable audio cache key', () => {
  assert.equal(vocabularySpeechHash(' Hello '), vocabularySpeechHash('hello'));
  assert.notEqual(vocabularySpeechHash('hello'), vocabularySpeechHash('goodbye'));
});

test('a ready audio entry is reused without queuing another generation', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ textHash: vocabularySpeechHash(word.name) }) }));
  const update = mock.method(VocabularySpeech, 'updateOne', async () => { throw new Error('Unexpected audio reset'); });
  try {
    await enqueueVocabularySpeech(word);
    assert.equal(find.mock.callCount(), 1);
    assert.equal(update.mock.callCount(), 0);
  } finally {
    find.mock.restore();
    update.mock.restore();
  }
});

test('only ready audio for the current word is returned', async () => {
  const audio = Buffer.from('RIFFaudio');
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio }) }));
  try {
    assert.deepEqual(await getCachedVocabularySpeech(word), audio);
    assert.deepEqual(find.mock.calls[0].arguments[0], {
      vocabulary: word._id,
      user: word.user,
      textHash: vocabularySpeechHash(word.name),
      status: 'ready',
    });
  } finally {
    find.mock.restore();
  }
});

test('corrupt stored audio is queued again', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio: Buffer.from('bad') }) }));
  const update = mock.method(VocabularySpeech, 'updateOne', async () => ({}));
  try {
    assert.equal(await getCachedVocabularySpeech(word), null);
    assert.equal(update.mock.calls[0].arguments[1].$set.status, 'pending');
    assert.equal(update.mock.calls[0].arguments[1].$unset.audio, '');
  } finally {
    find.mock.restore();
    update.mock.restore();
  }
});

test('renaming a word queues fresh audio without reusing the previous voice', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ textHash: vocabularySpeechHash('old word') }) }));
  const update = mock.method(VocabularySpeech, 'updateOne', async () => ({}));
  try {
    await enqueueVocabularySpeech(word);
    const [filter, changes] = update.mock.calls[0].arguments;
    assert.deepEqual(filter.textHash, { $ne: vocabularySpeechHash(word.name) });
    assert.equal(changes.$set.status, 'pending');
    assert.equal(changes.$unset.audio, '');
  } finally {
    find.mock.restore();
    update.mock.restore();
  }
});
