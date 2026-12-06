import assert from 'node:assert/strict';
import test from 'node:test';

import { getInterpreterTokens, saveInterpreterSegment } from '../src/controllers/live-interpreter-controller.js';
import { requireFeature } from '../src/middleware/require-feature.js';
import { InterpreterSession } from '../src/models/InterpreterSession.js';
import { isInterpreterPair } from '../src/utils/interpreter-languages.js';

const owned = { user: 'learner', _id: 'session' };
const request = { user: { _id: owned.user }, params: { id: owned._id } };

test('interpreter access is independent and the languages must be distinct', () => {
  const middleware = requireFeature('liveInterpreter');
  for (const [user, allowed] of [
    [{ role: 'admin' }, true],
    [{ role: 'user', permissions: { speakingTutor: true } }, false],
    [{ role: 'user', permissions: { liveInterpreter: true } }, true],
  ]) middleware({ user }, {}, (error) => assert.equal(error?.statusCode, allowed ? undefined : 403));
  assert.equal(isInterpreterPair(['vi', 'en']), true);
  assert.equal(isInterpreterPair(['pt-BR', 'pt-PT']), false);
  assert.equal(isInterpreterPair(['vi', 'unsupported']), false);
});

test('issues two independently constrained tokens for an owned session', async (context) => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_LIVE_TRANSLATE_MODEL;
  process.env.GEMINI_API_KEY = 'mock-key';
  process.env.GEMINI_LIVE_TRANSLATE_MODEL = 'mock-live-translate';
  context.after(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_LIVE_TRANSLATE_MODEL;
    else process.env.GEMINI_LIVE_TRANSLATE_MODEL = originalModel;
  });
  context.mock.method(InterpreterSession, 'findOne', (filter) => {
    assert.deepEqual(filter, owned);
    return { select: () => ({ lean: async () => ({ languages: ['vi', 'en'] }) }) };
  });
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /\/v1beta\/auth_tokens$/u);
    const { uses, bidiGenerateContentSetup: setup } = JSON.parse(options.body);
    assert.equal(uses, 1);
    assert.equal(setup.model, 'models/mock-live-translate');
    assert.deepEqual(setup.inputAudioTranscription.languageCodes, ['vi', 'en']);
    assert.equal(setup.realtimeInputConfig.activityHandling, 'NO_INTERRUPTION');
    assert.equal(setup.realtimeInputConfig.automaticActivityDetection.disabled, true);
    const translation = setup.generationConfig.translationConfig;
    assert.equal(translation.echoTargetLanguage, false);
    const targetName = { vi: 'Vietnamese', en: 'English' }[translation.targetLanguageCode];
    const sourceName = targetName === 'Vietnamese' ? 'English' : 'Vietnamese';
    const instructions = setup.systemInstruction.parts[0].text;
    assert.ok(instructions.includes(`The speaker speaks ${sourceName}.`));
    assert.ok(instructions.includes(`complete, grammatical, natural ${targetName} translation`));
    assert.match(instructions, /entire source utterance until its activity ends/u);
    assert.match(instructions, /Reorder words and clauses as needed/u);
    assert.match(instructions, /names, numbers, dates, units, negation, uncertainty/u);
    assert.match(instructions, /sentence sequence/u);
    assert.match(instructions, /without partial drafts, source-language words/u);
    if (translation.targetLanguageCode === 'en') assert.match(instructions, /How do we do that\?/u);
    return Response.json({ name: `temp-${translation.targetLanguageCode}` });
  });
  const response = { set(name, value) { assert.deepEqual([name, value], ['Cache-Control', 'no-store']); }, json(payload) { this.payload = payload; } };
  await getInterpreterTokens(request, response);
  assert.deepEqual(response.payload.data.channels.map(({ targetLanguage, token }) => [targetLanguage, token]), [['vi', 'temp-vi'], ['en', 'temp-en']]);
  assert.equal(JSON.stringify(response.payload).includes('mock-key'), false);
});

test('an interpretation retry returns the already saved transcript for its owner', async (context) => {
  const segment = { eventId: 'event', sourceLanguage: 'en', targetLanguage: 'vi', original: 'Hello', translation: 'Xin chào' };
  context.mock.method(InterpreterSession, 'findOneAndUpdate', (filter) => {
    assert.deepEqual(filter, { ...owned, languages: { $all: ['en', 'vi'] }, 'segments.eventId': { $ne: 'event' } });
    return { lean: async () => null };
  });
  context.mock.method(InterpreterSession, 'findOne', (filter) => {
    assert.deepEqual(filter, owned);
    return { lean: async () => ({ languages: ['vi', 'en'], segments: [segment] }) };
  });
  const response = { json(payload) { this.payload = payload; } };
  await saveInterpreterSegment({ ...request, body: segment }, response);
  assert.deepEqual(response.payload.data, segment);
});
