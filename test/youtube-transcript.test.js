import assert from 'node:assert/strict';
import test from 'node:test';
import { YoutubeTranscript } from 'youtube-transcript';

import { getYouTubeTranscript } from '../src/controllers/youtube-transcript-controller.js';
import { formatYouTubeTranscript, getYouTubeVideoId } from '../src/utils/youtube-transcript.js';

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

test('keeps second-based captions at their original time', () => {
  assert.equal(
    formatYouTubeTranscript([{ offset: 83.7, duration: 2.1, text: 'A sentence.' }]),
    '1:23\tA sentence.'
  );
});

test('removes a leading speaker marker from imported subtitles', () => {
  assert.equal(
    formatYouTubeTranscript([{ offset: 1.2, duration: 2.1, text: '>> I would say Doom.' }]),
    '0:01\tI would say Doom.'
  );
});

test('loads English captions and returns a title and editable content', async (context) => {
  context.mock.method(YoutubeTranscript, 'fetchTranscript', async (videoId, options) => {
    assert.equal(videoId, 'jNQXAC9IVRw');
    assert.equal(options.lang, 'en');
    return [{ offset: 1.2, duration: 2.1, text: 'Hello there.' }];
  });
  context.mock.method(globalThis, 'fetch', async () => Response.json({ title: 'A YouTube lesson' }));
  const response = { json(payload) { this.payload = payload; } };
  await getYouTubeTranscript({ body: { url: 'https://youtu.be/jNQXAC9IVRw' } }, response);
  assert.deepEqual(response.payload.data, {
    title: 'A YouTube lesson',
    content: '0:01\tHello there.',
  });
});
