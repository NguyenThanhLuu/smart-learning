import assert from 'node:assert/strict';
import test from 'node:test';
import { getYouTubeTranscript } from '../src/controllers/youtube-transcript-controller.js';
import { punctuateYouTubeTranscript } from '../src/controllers/youtube-punctuation-controller.js';
import { fetchSupadataTranscript } from '../src/utils/supadata.js';
import { formatYouTubeTranscript, getYouTubeVideoId, needsTranscriptPunctuation } from '../src/utils/youtube-transcript.js';

test('accepts supported YouTube links and rejects unrelated hosts', () => {
  assert.equal(getYouTubeVideoId('https://www.youtube.com/watch?v=jNQXAC9IVRw&t=4'), 'jNQXAC9IVRw');
  assert.equal(getYouTubeVideoId('https://youtu.be/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.equal(getYouTubeVideoId('https://youtube.com/shorts/jNQXAC9IVRw'), 'jNQXAC9IVRw');
  assert.throws(() => getYouTubeVideoId('https://youtube.com.evil.example/watch?v=jNQXAC9IVRw'), { statusCode: 400 });
});

test('formats millisecond captions into unique reading timeline rows', () => {
  const content = formatYouTubeTranscript([
    { offset: 1200, duration: 2100, text: 'Hello' },
    { offset: 1700, duration: 1000, text: 'there' },
    { offset: 3601000, duration: 1200, text: 'One hour later' },
  ]);
  assert.equal(content, '0:01\tHello there\n1:00:01\tOne hour later');
});

test('keeps short millisecond captions at their original time', () => {
  assert.equal(
    formatYouTubeTranscript([{ offset: 83.7, duration: 25, text: 'A sentence.' }]),
    '0:00\tA sentence.'
  );
});

test('removes a leading speaker marker from imported subtitles', () => {
  assert.equal(
    formatYouTubeTranscript([{ offset: 1200, duration: 2100, text: '>> I would say Doom.' }]),
    '0:01\tI would say Doom.'
  );
});

test('requests punctuation only when the subtitle text is sparsely punctuated', () => {
  assert.equal(needsTranscriptPunctuation('0:01\tHello there.\n0:03\tHow are you?'), false);
  assert.equal(needsTranscriptPunctuation('0:01\thello there\n0:03\thow are you'), true);
  assert.equal(needsTranscriptPunctuation('0:01\tWe arrived at 3:30. Everything was ready.'), false);
});

test('punctuation endpoint sends plain transcript with context and returns natural prose', async (context) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  context.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    const prompt = body.contents[0].parts[0].text;
    assert.match(prompt, /PREVIOUS transcript context \(read only\): "Before this"/u);
    assert.match(prompt, /FOLLOWING transcript context \(read only\): "after that"/u);
    assert.match(prompt, /TARGET transcript: "hello there how are you"/u);
    assert.doesNotMatch(prompt, /0:01/u);
    assert.equal(body.generationConfig.responseMimeType, undefined);
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Hello there. How are you?' }] } }],
    });
  });
  const response = { json(payload) { this.payload = payload; } };
  await punctuateYouTubeTranscript({ body: {
    content: 'hello there how are you',
    previousContext: 'Before this', nextContext: 'after that',
  } }, response);
  assert.equal(response.payload.data.content, 'Hello there. How are you?');
});

test('loads English captions and returns a title and editable content', async (context) => {
  const previousApiKey = process.env.SUPADATA_API_KEY;
  process.env.SUPADATA_API_KEY = 'test-key';
  context.after(() => {
    if (previousApiKey === undefined) delete process.env.SUPADATA_API_KEY;
    else process.env.SUPADATA_API_KEY = previousApiKey;
  });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url: new URL(url), key: options.headers['x-api-key'] });
    if (requests.length === 1) {
      return Response.json({ lang: 'en', content: [{ offset: 1200, duration: 2100, text: 'Hello there.' }] });
    }
    return Response.json({ title: 'A YouTube lesson' });
  });
  const response = { json(payload) { this.payload = payload; } };
  await getYouTubeTranscript({ body: { url: 'https://youtu.be/jNQXAC9IVRw' } }, response);
  assert.deepEqual(response.payload.data, {
    title: 'A YouTube lesson',
    content: '0:01\tHello there.',
    needsPunctuation: false,
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url.pathname, '/v1/transcript');
  assert.equal(requests[0].url.searchParams.get('url'), 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  assert.equal(requests[0].url.searchParams.get('lang'), 'en');
  assert.equal(requests[0].url.searchParams.get('mode'), 'native');
  assert.equal(requests[0].key, 'test-key');
  assert.equal(requests[1].url.pathname, '/v1/metadata');
});

test('rejects another language when English captions are unavailable', async (context) => {
  const previousApiKey = process.env.SUPADATA_API_KEY;
  process.env.SUPADATA_API_KEY = 'test-key';
  context.after(() => {
    if (previousApiKey === undefined) delete process.env.SUPADATA_API_KEY;
    else process.env.SUPADATA_API_KEY = previousApiKey;
  });
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    lang: 'es',
    content: [{ offset: 1000, text: 'Hola.' }],
  }));

  await assert.rejects(fetchSupadataTranscript('jNQXAC9IVRw'), {
    statusCode: 422,
    message: 'This video has no English subtitles.',
  });
});

test('polls a Supadata job until timestamped captions are ready', async (context) => {
  const previousApiKey = process.env.SUPADATA_API_KEY;
  process.env.SUPADATA_API_KEY = 'test-key';
  context.after(() => {
    if (previousApiKey === undefined) delete process.env.SUPADATA_API_KEY;
    else process.env.SUPADATA_API_KEY = previousApiKey;
  });
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (url) => {
    calls += 1;
    if (calls === 1) return Response.json({ jobId: 'job-123' }, { status: 202 });
    assert.equal(new URL(url).pathname, '/v1/transcript/job-123');
    return Response.json({
      status: 'completed',
      lang: 'en',
      content: [{ offset: 1200, duration: 1000, text: 'Hello.' }],
    });
  });

  assert.deepEqual(await fetchSupadataTranscript('jNQXAC9IVRw'), [
    { offset: 1200, duration: 1000, text: 'Hello.' },
  ]);
  assert.equal(calls, 2);
});

test('reports unavailable captions and missing API configuration', async (context) => {
  const previousApiKey = process.env.SUPADATA_API_KEY;
  context.after(() => {
    if (previousApiKey === undefined) delete process.env.SUPADATA_API_KEY;
    else process.env.SUPADATA_API_KEY = previousApiKey;
  });
  delete process.env.SUPADATA_API_KEY;
  await assert.rejects(fetchSupadataTranscript('jNQXAC9IVRw'), { statusCode: 503 });

  process.env.SUPADATA_API_KEY = 'test-key';
  context.mock.method(globalThis, 'fetch', async () => Response.json(
    { error: 'transcript-unavailable' },
    { status: 206 }
  ));
  await assert.rejects(fetchSupadataTranscript('jNQXAC9IVRw'), { statusCode: 422 });
});
