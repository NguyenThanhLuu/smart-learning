import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { Vocabulary } from '../src/models/Vocabulary.js';
import { VocabularySpeech } from '../src/models/VocabularySpeech.js';
import { EdgeTTS } from 'node-edge-tts';
import { getVocabularySpeech } from '../src/controllers/vocabulary-controller.js';
import { generateVocabularySpeech, getCachedVocabularySpeech, vocabularySpeechHash } from '../src/utils/vocabulary-speech.js';
import { EDGE_OUTPUT_FORMAT } from '../src/utils/edge-speech.js';

const word = { _id: 'word-1', user: 'user-1', name: 'Hello' };
const audio = Buffer.from('ID3audio');

test('the same vocabulary text has one stable audio cache key', () => {
  assert.equal(vocabularySpeechHash(' Hello '), vocabularySpeechHash('hello'));
  assert.notEqual(vocabularySpeechHash('hello'), vocabularySpeechHash('goodbye'));
});

test('saved audio is read only for the current word and its owner', async () => {
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio, mimeType: 'audio/mpeg', edgeFormat: EDGE_OUTPUT_FORMAT }) }));
  try {
    assert.deepEqual(await getCachedVocabularySpeech(word), { audio, mimeType: 'audio/mpeg' });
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
  const find = mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => ({ audio, mimeType: 'audio/mpeg', edgeFormat: EDGE_OUTPUT_FORMAT }) }));
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected AI call'); });
  try {
    assert.deepEqual(await generateVocabularySpeech(word), { audio, mimeType: 'audio/mpeg' });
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
  const fetch = mock.method(globalThis, 'fetch', () => assert.fail('Vocabulary must not call Gemini'));
  const edge = mock.method(EdgeTTS.prototype, 'streamAudio', async function* () { yield audio; });
  try {
    assert.deepEqual(await generateVocabularySpeech(word), { audio, mimeType: 'audio/mpeg' });
    assert.deepEqual(findWord.mock.calls[0].arguments[0], { _id: word._id, user: word.user });
    const [filter, update, options] = save.mock.calls[0].arguments;
    assert.deepEqual(filter, { vocabulary: word._id, user: word.user });
    assert.equal(update.$set.textHash, vocabularySpeechHash(word.name));
    assert.deepEqual(update.$set.audio, audio);
    assert.equal(update.$set.mimeType, 'audio/mpeg');
    assert.equal(options.upsert, true);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    findAudio.mock.restore();
    findWord.mock.restore();
    edge.mock.restore();
    save.mock.restore();
    fetch.mock.restore();
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('saved MP3 audio is returned for the same owner without generating it again', async () => {
  const mp3 = Buffer.from('ID3saved-audio');
  const find = mock.method(VocabularySpeech, 'findOne', () => ({
    select: async () => ({ audio: mp3, mimeType: 'audio/mpeg', edgeFormat: EDGE_OUTPUT_FORMAT }),
  }));
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected AI call'); });
  try {
    assert.deepEqual(await generateVocabularySpeech(word), { audio: mp3, mimeType: 'audio/mpeg' });
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    find.mock.restore();
    fetch.mock.restore();
  }
});

test('older 48 kbps Edge audio is regenerated instead of reused', async () => {
  const mp3 = Buffer.from('ID3old-audio');
  const find = mock.method(VocabularySpeech, 'findOne', () => ({
    select: async () => ({ audio: mp3, mimeType: 'audio/mpeg' }),
  }));
  try {
    assert.equal(await getCachedVocabularySpeech(word), null);
  } finally {
    find.mock.restore();
  }
});

test('a saved Edge word is not reused for a different selected reader', async () => {
  const mp3 = Buffer.from('ID3saved-audio');
  const find = mock.method(VocabularySpeech, 'findOne', () => ({
    select: async () => ({ audio: mp3, mimeType: 'audio/mpeg', edgeFormat: EDGE_OUTPUT_FORMAT,
      edgeVoice: 'en-US-AriaNeural' }),
  }));
  try {
    assert.equal(await getCachedVocabularySpeech(word, 'en-US-GuyNeural'), null);
    assert.deepEqual(await getCachedVocabularySpeech(word, 'en-US-AriaNeural'), { audio: mp3, mimeType: 'audio/mpeg' });
  } finally {
    find.mock.restore();
  }
});

test('new Edge MP3 is saved for only the requested vocabulary and user', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousEdge = process.env.EDGE_TTS_ENABLED;
  delete process.env.GEMINI_API_KEY;
  process.env.EDGE_TTS_ENABLED = 'true';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousEdge === undefined) delete process.env.EDGE_TTS_ENABLED;
    else process.env.EDGE_TTS_ENABLED = previousEdge;
  });
  const mp3 = Buffer.from('ID3generated-audio');
  context.mock.method(VocabularySpeech, 'findOne', () => ({ select: async () => null }));
  context.mock.method(Vocabulary, 'findOne', () => ({ select: async () => ({ name: word.name }) }));
  const save = context.mock.method(VocabularySpeech, 'updateOne', async () => ({}));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.voice, 'en-US-GuyNeural');
    yield mp3;
  });
  assert.deepEqual(await generateVocabularySpeech(word, 'en-US-GuyNeural'), { audio: mp3, mimeType: 'audio/mpeg' });
  const [filter, update] = save.mock.calls[0].arguments;
  assert.deepEqual(filter, { vocabulary: word._id, user: word.user });
  assert.deepEqual(update.$set.audio, mp3);
  assert.equal(update.$set.mimeType, 'audio/mpeg');
  assert.equal(update.$set.edgeFormat, EDGE_OUTPUT_FORMAT);
  assert.equal(update.$set.edgeVoice, 'en-US-GuyNeural');
});

test('a second device receives saved MP3 from the owned vocabulary endpoint', async (context) => {
  const mp3 = Buffer.from('ID3saved-audio');
  context.mock.method(Vocabulary, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: word._id, user: word.user });
    return word;
  });
  context.mock.method(VocabularySpeech, 'findOne', () => ({
    select: async () => ({ audio: mp3, mimeType: 'audio/mpeg', edgeFormat: EDGE_OUTPUT_FORMAT }),
  }));
  const response = {
    setHeader(name, value) { this.headers ||= {}; this.headers[name] = value; },
    type(value) { this.mimeType = value; return this; },
    send(value) { this.body = value; },
  };
  await getVocabularySpeech({ params: { id: word._id }, user: { _id: word.user }, query: { text: word.name } }, response);
  assert.equal(response.mimeType, 'audio/mpeg');
  assert.deepEqual(response.body, mp3);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
});
