import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';

import { fetchYouTubeResource } from '../src/utils/youtube-fetch.js';

test('routes transcript requests through the configured proxy', { timeout: 5000 }, async (context) => {
  const previousProxyUrl = process.env.YOUTUBE_PROXY_URL;
  const requests = [];
  const proxy = createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers['proxy-authorization'] });
    response.setHeader('Content-Type', 'application/json');
    response.end('{"ok":true}');
  });
  proxy.on('connect', (request, socket) => {
    requests.push({ tunnel: request.url, authorization: request.headers['proxy-authorization'] });
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', (data) => {
      requests.push({ forwarded: data.toString().split('\r\n')[0] });
      socket.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{"ok":true}');
    });
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  context.after(async () => {
    if (previousProxyUrl === undefined) delete process.env.YOUTUBE_PROXY_URL;
    else process.env.YOUTUBE_PROXY_URL = previousProxyUrl;
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  });

  const { port } = proxy.address();
  process.env.YOUTUBE_PROXY_URL = `http://learner:secret@127.0.0.1:${port}`;
  const response = await fetchYouTubeResource('http://youtube.test/captions');

  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(requests, [
    {
      tunnel: 'youtube.test:80',
      authorization: `Basic ${Buffer.from('learner:secret').toString('base64')}`,
    },
    { forwarded: 'GET /captions HTTP/1.1' },
  ]);
});

test('tunnels HTTPS YouTube requests through the proxy', { timeout: 5000 }, async (context) => {
  const previousProxyUrl = process.env.YOUTUBE_PROXY_URL;
  let tunnel;
  const proxy = createServer();
  proxy.on('connect', (request, socket) => {
    tunnel = request.url;
    socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  context.after(async () => {
    if (previousProxyUrl === undefined) delete process.env.YOUTUBE_PROXY_URL;
    else process.env.YOUTUBE_PROXY_URL = previousProxyUrl;
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  });

  process.env.YOUTUBE_PROXY_URL = `http://127.0.0.1:${proxy.address().port}`;
  await assert.rejects(fetchYouTubeResource('https://www.youtube.com/watch?v=jNQXAC9IVRw'), {
    statusCode: 503,
  });
  assert.equal(tunnel, 'www.youtube.com:443');
});

test('rejects an unsupported proxy scheme without exposing its URL', async (context) => {
  const previousProxyUrl = process.env.YOUTUBE_PROXY_URL;
  context.after(() => {
    if (previousProxyUrl === undefined) delete process.env.YOUTUBE_PROXY_URL;
    else process.env.YOUTUBE_PROXY_URL = previousProxyUrl;
  });
  process.env.YOUTUBE_PROXY_URL = 'socks5://learner:secret@proxy.example:1080';

  await assert.rejects(fetchYouTubeResource('https://www.youtube.com/watch?v=jNQXAC9IVRw'), {
    statusCode: 503,
    message: 'The YouTube proxy configuration is invalid.',
  });
});
