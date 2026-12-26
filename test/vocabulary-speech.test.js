import assert from 'node:assert/strict';
import test from 'node:test';
import { EdgeTTS } from 'node-edge-tts';

import { Vocabulary } from '../src/models/Vocabulary.js';
import { VocabularySpeech } from '../src/models/VocabularySpeech.js';
import { createVocabularySpeech, getVocabularySpeech } from '../src/controllers/vocabulary-controller.js';
import { generateVocabularySpeech, vocabularySpeechHash } from '../src/utils/vocabulary-speech.js';

const word = { _id: 'word-1', user: 'user-1', name: 'Hello' };
const audio = Buffer.from('ID3audio');
const request = (body = { text: word.name }) => ({
  params: { id: word._id }, user: { _id: word.user }, body,
});
const response = () => ({
  setHeader(name, value) { this.headers ||= {}; this.headers[name] = value; },
  type(value) { this.mimeType = value; return this; },
  send(value) { this.body = value; },
  status(value) { this.statusCode = value; return this; },
  end() { this.ended = true; },
});

test.beforeEach((context) => {
  const previous = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, EDGE_TTS_ENABLED: process.env.EDGE_TTS_ENABLED };
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.EDGE_TTS_ENABLED = 'true';
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const method of ['findOne', 'updateOne', 'create']) {
    const operation = context.mock.method(VocabularySpeech, method, () => assert.fail('Vocabulary audio must not access MongoDB.'));
    context.after(() => assert.equal(operation.mock.callCount(), 0));
  }
  context.mock.method(globalThis, 'fetch', () => assert.fail('Vocabulary must not call Gemini.'));
});

test('vocabulary text comparison stays insensitive to case and whitespace', () => {
  assert.equal(vocabularySpeechHash(' Hello '), vocabularySpeechHash('hello'));
  assert.notEqual(vocabularySpeechHash('hello'), vocabularySpeechHash('goodbye'));
});

test('legacy cache probes return empty without reading MongoDB audio or calling Edge', async (context) => {
  context.mock.method(Vocabulary, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: word._id, user: word.user });
    return word;
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', () => assert.fail('A cache probe must not generate audio.'));
  const result = response();
  await getVocabularySpeech(request(), result);
  assert.equal(result.statusCode, 204);
  assert.equal(result.body, undefined);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
});

test('each uncached request generates Edge MP3 without storing or reusing database audio', async (context) => {
  const find = context.mock.method(Vocabulary, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: word._id, user: word.user });
    return word;
  });
  const edge = context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.lang, 'en-US');
    yield audio;
  });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = response();
    await createVocabularySpeech(request(), result);
    assert.equal(result.mimeType, 'audio/mpeg');
    assert.deepEqual(result.body, audio);
    assert.equal(result.headers['Cache-Control'], 'private, no-store');
  }
  assert.equal(edge.mock.callCount(), 2);
  assert.equal(find.mock.callCount(), 2);
});

test('pronunciation honors the selected Edge reader', async (context) => {
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    assert.equal(this.voice, 'en-US-GuyNeural');
    yield audio;
  });
  assert.deepEqual(await generateVocabularySpeech(word, 'en-US-GuyNeural'), { audio, mimeType: 'audio/mpeg' });
});

test('pronunciation endpoints reject another account before generating audio', async (context) => {
  context.mock.method(Vocabulary, 'findOne', async (filter) => {
    assert.equal(filter.user, 'another-user');
    return null;
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', () => assert.fail('An unowned word must not generate audio.'));
  for (const endpoint of [createVocabularySpeech, getVocabularySpeech]) {
    await assert.rejects(endpoint({ ...request(), user: { _id: 'another-user' } }, response()), { statusCode: 404 });
  }
});

test('a stale word name is not pronounced after an edit', async (context) => {
  context.mock.method(Vocabulary, 'findOne', async () => ({ ...word, name: 'Goodbye' }));
  context.mock.method(EdgeTTS.prototype, 'streamAudio', () => assert.fail('A stale request must not generate audio.'));
  const result = response();
  await createVocabularySpeech(request(), result);
  assert.equal(result.statusCode, 204);
});

test('both Edge failures return no audio so the device can speak and retry Edge next time', async (context) => {
  context.mock.method(Vocabulary, 'findOne', async () => word);
  const edge = context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
    throw new Error('Edge is unavailable.');
  });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = response();
    await createVocabularySpeech(request(), result);
    assert.equal(result.statusCode, 204);
  }
  assert.equal(edge.mock.callCount(), 4);
});

test('invalid Edge audio is never returned as a cacheable pronunciation', async (context) => {
  context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () { yield Buffer.from('invalid-audio'); });
  assert.equal(await generateVocabularySpeech(word), null);
});
