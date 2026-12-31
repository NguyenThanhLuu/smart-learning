import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { EdgeTTS } from 'node-edge-tts';
import { Article } from '../src/models/Article.js';
import { ArticleTranslationChunk } from '../src/models/ArticleTranslationChunk.js';
import { generateArticleSpeech, generateTranslatedArticleSpeech } from '../src/controllers/speech-controller.js';
import { resetLocalTtsQuota } from '../src/utils/gemini-tts-quota.js';

test.beforeEach((context) => {
  resetLocalTtsQuota();
  const settings = {
    GEMINI_API_KEY: 'test-key', GEMINI_TTS_MODEL: 'test-primary-tts',
    GEMINI_TTS_FALLBACK_MODEL: 'test-backup-tts', EDGE_TTS_ENABLED: 'true',
  };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
});

for (const scenario of [
  { name: 'English article', text: 'Read this English article.', handler: generateArticleSpeech },
  { name: 'Vietnamese article', text: 'Xin chào, đây là bài viết tiếng Việt.', handler: generateArticleSpeech },
  { name: 'Spanish translation', text: 'Esta es la traducción del artículo.', handler: generateTranslatedArticleSpeech },
]) {
  for (const snapshot of [undefined, 'Charon']) {
    test(`${scenario.name} streaming uses the ${snapshot ? 'captured' : 'saved'} reader for both models`, async (context) => {
      const expectedVoice = snapshot || 'Sulafat';
      const models = [];
      context.mock.method(Article, 'findOne', async () => ({ content: scenario.text, title: 'Article' }));
      context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: scenario.text }]);
      context.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        models.push(body.model);
        assert.deepEqual(body.generation_config.speech_config, [{ voice: expectedVoice }]);
        if (models.length === 1) return Response.json({}, { status: 503 });
        return new Response([
          { event_type: 'step.delta', delta: { type: 'audio', data: Buffer.alloc(4).toString('base64') } },
          { event_type: 'interaction.completed' },
        ].map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''));
      });
      const response = new EventEmitter();
      const events = [];
      response.setHeader = () => {};
      response.write = (packet) => { events.push(JSON.parse(packet.slice(6))); return true; };
      response.end = () => { response.writableEnded = true; };
      await scenario.handler({
        params: { id: 'article' }, user: { _id: 'owner', role: 'admin', learningPreferences: { geminiTtsVoice: 'Sulafat' } },
        headers: { 'x-native-language': 'es' },
        body: { text: scenario.text, stream: true, ...(snapshot ? { geminiTtsVoice: snapshot } : {}) },
      }, response);
      assert.deepEqual(models, ['test-primary-tts', 'test-backup-tts']);
      assert.deepEqual(events.map((event) => event.type), ['audio', 'complete']);
      assert.ok(events.every((event) => event.voice === expectedVoice));
    });
  }
  for (const successOn of [1, 2, 0]) {
    test(scenario.name + ' uses ' + (successOn ? 'Gemini model ' + successOn : 'no replacement reader after both Gemini attempts'), async (context) => {
      const calls = [];
      const wav = Buffer.from('RIFFsample').toString('base64');
      context.mock.method(Article, 'findOne', async () => ({ content: scenario.text, title: 'Article' }));
      context.mock.method(ArticleTranslationChunk, 'find', async () => [{ cursor: 0, text: scenario.text }]);
      context.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        calls.push(body.model);
        assert.equal(body.input[0].content[0].text, scenario.text);
        assert.deepEqual(body.generation_config.speech_config, [{ voice: 'Orus' }]);
        assert.doesNotMatch(body.input[0].content[0].annotations[0].style, /female/i);
        if (calls.length === successOn) {
          return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: wav }] }] });
        }
        return calls.length === 1 ? Response.json({ error: 'quota' }, { status: 429 })
          : Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'invalid' }] }] });
      });
      context.mock.method(EdgeTTS.prototype, 'streamAudio', async function* () {
        calls.push('edge');
        yield Buffer.from('ID3fallback');
      });
      const response = { json(payload) { this.data = payload.data; } };
      const request = {
        params: { id: 'article' }, user: { _id: 'owner', role: 'admin', learningPreferences: { geminiTtsVoice: 'Sulafat' } },
        headers: { 'x-native-language': 'es' }, body: { text: scenario.text, geminiTtsVoice: 'Orus' },
      };
      if (!successOn) {
        await assert.rejects(scenario.handler(request, response), { statusCode: 503 });
        assert.deepEqual(calls, ['test-primary-tts', 'test-backup-tts']);
        return;
      }
      await scenario.handler(request, response);
      assert.deepEqual(calls, successOn === 1 ? ['test-primary-tts']
        : successOn === 2 ? ['test-primary-tts', 'test-backup-tts']
          : ['test-primary-tts', 'test-backup-tts', 'edge']);
      assert.equal(response.data.mimeType, successOn ? 'audio/wav' : 'audio/mpeg');
      if (successOn) assert.equal(response.data.voice, 'Orus');
    });
  }
}

test('cancelling full article speech after the first model prevents all fallback requests', async (context) => {
  const controller = new AbortController();
  const calls = [];
  context.mock.method(Article, 'findOne', async () => ({ content: 'Hello world.' }));
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls.push(JSON.parse(options.body).model);
    controller.abort();
    throw new Error('Cancelled');
  });
  context.mock.method(EdgeTTS.prototype, 'streamAudio', () => assert.fail('Must not start Edge after cancellation'));
  await assert.rejects(generateArticleSpeech({
    params: { id: 'article' }, user: { _id: 'owner' }, body: { text: 'Hello world.' }, signal: controller.signal,
  }, {}), { statusCode: 499 });
  assert.deepEqual(calls, ['test-primary-tts']);
});
