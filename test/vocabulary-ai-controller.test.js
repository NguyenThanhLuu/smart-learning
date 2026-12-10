import assert from 'node:assert/strict';
import test from 'node:test';

import { suggestVocabulary } from '../src/controllers/vocabulary-ai-controller.js';
import { Vocabulary } from '../src/models/Vocabulary.js';

test('suggests American IPA and Vietnamese meaning for a phrase', async (context) => {
  context.mock.method(Vocabulary, 'exists', async () => null);
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).contents[0].parts[0].text;
    assert.match(prompt, /lots of questions/);
    assert.match(prompt, /General American IPA/);
    return {
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ pronunciation: '/lɑts əv ˈkwɛstʃənz/', meaning: 'nhiều câu hỏi' }) }] } }] }),
    };
  });
  const response = { json(payload) { this.payload = payload; } };
  await suggestVocabulary({ body: { name: 'lots of questions' }, user: { _id: 'user-id' } }, response);
  assert.deepEqual(response.payload.data, { pronounce: 'lɑts əv ˈkwɛstʃənz', meaning: 'nhiều câu hỏi' });
});

test('adds part-of-speech labels to the suggested meaning of a single word', async (context) => {
  context.mock.method(Vocabulary, 'exists', async () => null);
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(body.generationConfig.responseSchema.required, ['pronunciation', 'senses']);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      pronunciation: '/rʌn/',
      senses: [
        { partOfSpeech: 'v', meaning: 'chạy' },
        { partOfSpeech: 'n', meaning: 'cuộc chạy' },
      ],
    }) }] } }] });
  });
  const response = { json(payload) { this.payload = payload; } };
  await suggestVocabulary({ body: { name: 'run' }, user: { _id: 'user-id' } }, response);
  assert.deepEqual(response.payload.data, { pronounce: 'rʌn', meaning: '(v) chạy, (n) cuộc chạy' });
});

test('does not accept an incomplete AI vocabulary suggestion', async (context) => {
  context.mock.method(Vocabulary, 'exists', async () => null);
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"pronunciation":"","meaning":"nghĩa"}' }] } }] }),
  }));
  await assert.rejects(suggestVocabulary({ body: { name: 'word' }, user: { _id: 'user-id' } }, {}), { statusCode: 502 });
});

test('rejects a saved word before any Gemini request', async (context) => {
  context.mock.method(Vocabulary, 'exists', async (filter) => {
    assert.deepEqual(filter, { name: 'lots of questions', user: 'user-id' });
    return { _id: 'saved-id' };
  });
  context.mock.method(globalThis, 'fetch', async () => {
    assert.fail('Gemini must not be called for a saved word');
  });
  await assert.rejects(
    suggestVocabulary({ body: { name: 'Lots of questions' }, user: { _id: 'user-id' } }, {}),
    { statusCode: 409, message: 'This word is already saved.' },
  );
});
