import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import {
  completeBackgroundMusicUpload, deleteBackgroundMusic, getBackgroundMusic,
  getBackgroundMusicChunk, startBackgroundMusicUpload, uploadBackgroundMusicChunk,
} from '../src/controllers/background-music-controller.js';
import { BackgroundMusic, BackgroundMusicChunk } from '../src/models/BackgroundMusic.js';

function responseRecorder() {
  return {
    statusCode: 200,
    status(value) { this.statusCode = value; return this; },
    type(value) { this.contentType = value; return this; },
    json(value) { this.data = value.data; return this; },
    send(value) { this.body = value; return this; },
    end() { return this; },
  };
}

test('uploads a private MP3 in chunks and makes it available after completion', async (context) => {
  const userId = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const audio = Buffer.from('ID3music');
  const chunks = new Map();
  const music = { user: userId, async save() {} };
  context.mock.method(BackgroundMusic, 'findOne', ({ user }) => {
    const result = user === userId ? music : null;
    return { lean: async () => result, then: (resolve) => resolve(result) };
  });
  context.mock.method(BackgroundMusic, 'findOneAndUpdate', async (_filter, update) => {
    Object.assign(music, update.$set);
    return music;
  });
  context.mock.method(BackgroundMusicChunk, 'deleteMany', async () => {});
  context.mock.method(BackgroundMusicChunk, 'updateMany', async () => {});
  context.mock.method(BackgroundMusicChunk, 'updateOne', async (filter, update) => {
    chunks.set(filter.index, update.$set.data);
  });
  context.mock.method(BackgroundMusicChunk, 'find', () => ({
    select() { return this; }, sort() { return this; },
    async lean() { return [...chunks].map(([index, data]) => ({ index, data: new mongoose.mongo.Binary(data) })); },
  }));
  context.mock.method(BackgroundMusicChunk, 'findOne', (filter) => ({
    async lean() { return { data: new mongoose.mongo.Binary(chunks.get(filter.index)) }; },
  }));
  const request = { user: { _id: userId }, body: { name: 'Quiet music.mp3', size: audio.length } };
  const started = responseRecorder();
  await startBackgroundMusicUpload(request, started);
  assert.equal(started.statusCode, 201);
  const { trackId } = started.data;
  assert.equal(music.pendingTrackId, trackId);
  await uploadBackgroundMusicChunk({ user: request.user, params: { trackId, index: '0' },
    body: { data: audio.toString('base64') } }, responseRecorder());
  const complete = responseRecorder();
  await completeBackgroundMusicUpload({ user: request.user, params: { trackId } }, complete);
  assert.equal(complete.data.name, 'Quiet music.mp3');
  const metadata = responseRecorder();
  await getBackgroundMusic({ user: request.user }, metadata);
  assert.equal(metadata.data.trackId, trackId);
  const downloaded = responseRecorder();
  await getBackgroundMusicChunk({ user: request.user, params: { trackId, index: '0' } }, downloaded);
  assert.deepEqual(downloaded.body, audio);
  assert.equal(downloaded.contentType, 'audio/mpeg');
  await assert.rejects(getBackgroundMusicChunk({ user: { _id: otherId }, params: { trackId, index: '0' } }, responseRecorder()),
    { statusCode: 404 });
  context.mock.method(BackgroundMusic, 'deleteOne', async () => {});
  await deleteBackgroundMusic({ user: request.user }, responseRecorder());
});
