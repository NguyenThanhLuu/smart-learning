import assert from 'node:assert/strict';
import test from 'node:test';
import { streamGeminiSpeech } from '../src/utils/gemini-tts-stream.js';
import { estimateSpeechTokens, reserveTtsQuota, resetLocalTtsQuota, millisecondsUntilTtsReset, settleTtsTokens } from '../src/utils/gemini-tts-quota.js';
import { generateArticleSpeech } from '../src/controllers/speech-controller.js';
import { Article } from '../src/models/Article.js';
import { articleSpeechSchema, articleNarrationProgressSchema } from '../src/schemas/request-schemas.js';
import { EventEmitter } from 'node:events';
import { GEMINI_TTS_VOICES } from '../src/utils/gemini-tts-voices.js';



test.beforeEach((context) => {
  resetLocalTtsQuota();
  const settings = { GEMINI_API_KEY: 'test-key', GEMINI_TTS_MODEL: 'primary', GEMINI_TTS_FALLBACK_MODEL: 'secondary',
    GEMINI_TTS_RPM: '3', GEMINI_TTS_TPM: '10000', GEMINI_TTS_RPD: '10' };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
});
const signal = () => new AbortController().signal;
const packet = (event) => 'data: ' + JSON.stringify(event) + '\n\n';
function speechStream(complete = true) {
  const text = (packet({ event_type: 'step.delta', delta: { type: 'audio', data: Buffer.from([0, 0, 1, 0]).toString('base64') } }) +
    (complete ? packet({ event_type: 'interaction.completed' }) : '')).replaceAll('\n', '\r\n');
  return new Response(new ReadableStream({ start(controller) {
    const bytes = new TextEncoder().encode(text);
    for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
    controller.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('large text reaches one Gemini request and audio deltas are relayed before completion', async (context) => {
  const text = 'A longer sentence. '.repeat(300);
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    models.push(body.model);
    assert.equal(body.stream, true);
    assert.equal(body.input[0].content[0].text, text);
    assert.equal(body.response_format.mime_type, 'audio/l16');
    assert.deepEqual(body.generation_config.speech_config, [{ voice: 'Gacrux' }]);
    return speechStream();
  });
  const events = await Array.fromAsync(streamGeminiSpeech({ text, language: 'en-US', signal: signal() }));
  assert.deepEqual(models, ['primary']);
  assert.deepEqual(events.map((event) => event.type), ['audio', 'complete']);
  assert.ok(events.every((event) => event.voice === 'Gacrux'));
});

for (const voice of GEMINI_TTS_VOICES) {
  for (const language of ['en-US', 'vi-VN']) {
    test(`${voice} remains the sole voice across both streaming models in ${language}`, async (context) => {
      const models = [];
      context.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        models.push(body.model);
        assert.deepEqual(body.generation_config.speech_config, [{ voice }]);
        const style = body.input[0].content[0].annotations[0].style;
        assert.ok(style.includes(language));
        assert.ok(style.length < 80);
        assert.doesNotMatch(style, /switch|consistent|speaker|identity|timbre|character/i);
        assert.doesNotMatch(style, /female|male/i);
        return models.length === 1 ? Response.json({}, { status: 503 }) : speechStream();
      });
      const events = await Array.fromAsync(streamGeminiSpeech({
        text: 'Read this text.', language, signal: signal(), geminiTtsVoice: voice,
      }));
      assert.deepEqual(models, ['primary', 'secondary']);
      assert.ok(events.length > 0 && events.every((event) => event.voice === voice));
    });
  }
}

test('unsupported narration voices are rejected before any upstream request', async (context) => {
  context.mock.method(globalThis, 'fetch', () => assert.fail('Invalid voices must not reach Gemini.'));
  await assert.rejects(Array.fromAsync(streamGeminiSpeech({
    text: 'Hello.', language: 'en-US', signal: signal(), geminiTtsVoice: 'Unknown',
  })), { statusCode: 400 });
  assert.equal(articleSpeechSchema.safeParse({ text: 'Hello.', stream: true, geminiTtsVoice: 'Unknown' }).success, false);
});

test('tries each available Gemini model once and signals Edge fallback after both failures', async (context) => {
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return Response.json({ error: 'unavailable' }, { status: 503 });
  });
  assert.deepEqual(await Array.fromAsync(streamGeminiSpeech({ text: 'Hello.', language: 'en-US', signal: signal() })), []);
  assert.deepEqual(models, ['primary', 'secondary']);
});

test('an interrupted partial generation never appends another model voice', async (context) => {
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async () => { calls += 1; return speechStream(false); });
  await assert.rejects(Array.fromAsync(streamGeminiSpeech({ text: 'Hello.', language: 'en-US', signal: signal() })),
    (error) => error.retryWithFallback === true && /complete/.test(error.message));
  assert.equal(calls, 1);
});

test('partial stream recovery tries only the secondary model and cannot repeat the primary', async (context) => {
  const models = [];
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    models.push(JSON.parse(options.body).model);
    return speechStream();
  });
  const events = await Array.fromAsync(streamGeminiSpeech({ text: 'Remaining text.', language: 'en-US', signal: signal(), fallbackOnly: true, geminiTtsVoice: 'Charon' }));
  assert.deepEqual(models, ['secondary']);
  assert.equal(events.at(-1).type, 'complete');
  assert.ok(events.every((event) => event.voice === 'Charon'));
});

test('large upstream audio deltas are split into small client packets without losing bytes', async (context) => {
  const source = Buffer.alloc(200000, 3);
  context.mock.method(globalThis, 'fetch', async () => new Response(
    packet({ event_type: 'step.delta', delta: { type: 'audio', data: source.toString('base64') } }) +
    packet({ event_type: 'interaction.completed' }), { headers: { 'Content-Type': 'text/event-stream' } }));
  const events = await Array.fromAsync(streamGeminiSpeech({ text: 'Hello.', language: 'en-US', signal: signal() }));
  const parts = events.filter((event) => event.type === 'audio').map((event) => Buffer.from(event.audio, 'base64'));
  assert.ok(parts.every((part) => part.length <= 48000));
  assert.deepEqual(Buffer.concat(parts), source);
});

test('rolling RPM and input-token quotas are shared between owners using the same model', async () => {
  const now = Date.UTC(2026, 11, 26, 12);
  assert.equal(await reserveTtsQuota('model', 6000, now), true);
  assert.equal(await reserveTtsQuota('model', 5000, now + 1), false);
  assert.equal(await reserveTtsQuota('model', 1000, now + 2), true);
  assert.equal(await reserveTtsQuota('model', 1000, now + 3), true);
  assert.equal(await reserveTtsQuota('model', 1000, now + 4), false);
  assert.equal(await reserveTtsQuota('model', 1000, now + 60001), true);
});

test('daily reservations reset at Pacific midnight and count failed attempts conservatively', async () => {
  const start = Date.UTC(2026, 11, 26, 12);
  for (let n = 0; n < 10; n += 1) assert.equal(await reserveTtsQuota('daily', 100, start + n * 61000), true);
  assert.equal(await reserveTtsQuota('daily', 100, start + 11 * 61000), false);
  const reset = millisecondsUntilTtsReset(start);
  assert.ok(reset > 19 * 3600000 && reset < 21 * 3600000);
  assert.equal(await reserveTtsQuota('daily', 100, start + reset + 1000), true);
});

test('reported input usage releases unused token reservations without restoring request quota', async () => {
  const now = Date.UTC(2026, 11, 26, 12);
  assert.equal(await reserveTtsQuota('usage', 6000, now), true);
  await settleTtsTokens('usage', now, 2000);
  assert.equal(await reserveTtsQuota('usage', 5000, now + 1), true);
  assert.equal(await reserveTtsQuota('usage', 4000, now + 2), false);
  assert.equal(await reserveTtsQuota('usage', 1000, now + 3), true);
  assert.equal(await reserveTtsQuota('usage', 1000, now + 4), false);
});

test('simultaneous reservations settle independently even when their timestamps match', async () => {
  const now = Date.UTC(2026, 11, 26, 12);
  assert.equal(await reserveTtsQuota('concurrent', 3000, now, 'first'), true);
  assert.equal(await reserveTtsQuota('concurrent', 3000, now, 'second'), true);
  await settleTtsTokens('concurrent', 'first', 2500);
  await settleTtsTokens('concurrent', 'second', 500);
  assert.equal(await reserveTtsQuota('concurrent', 7000, now + 1, 'third'), true);
});

test('only full-article streaming accepts large bodies and progress identifies the generated audio', () => {
  assert.ok(articleSpeechSchema.safeParse({ text: 'a'.repeat(5000), stream: true }).success);
  assert.equal(articleSpeechSchema.safeParse({ text: 'a'.repeat(5000), edgeOnly: true }).success, false);
  assert.ok(articleNarrationProgressSchema.safeParse({
    text: 'a'.repeat(5000), queueIndex: 0, offsetSeconds: 10, provider: 'gemini', audioId: 'a'.repeat(64),
  }).success);
  assert.ok(estimateSpeechTokens('hello') < 7000);
});

test('article ownership is checked before starting the streaming response', async (context) => {
  context.mock.method(Article, 'findOne', async () => null);
  const response = new EventEmitter();
  await assert.rejects(generateArticleSpeech({
    params: { id: 'article' }, user: { _id: 'other-owner' }, body: { text: 'Hello.', stream: true },
  }, response), { statusCode: 404 });
});

test('authorized article streaming returns audio events and completes the response', async (context) => {
  context.mock.method(Article, 'findOne', async () => ({ content: 'Hello world.' }));
  context.mock.method(globalThis, 'fetch', async () => speechStream());
  const response = new EventEmitter();
  response.setHeader = () => {};
  const packets = [];
  response.write = (data) => { packets.push(data); return true; };
  response.end = () => { response.writableEnded = true; };
  await generateArticleSpeech({
    params: { id: 'article' }, user: { _id: 'owner' }, body: { text: 'Hello world.', stream: true },
  }, response);
  assert.ok(packets.some((data) => data.includes('"type":"audio"')));
  assert.ok(packets.some((data) => data.includes('"type":"complete"')));
  assert.equal(response.writableEnded, true);
});
