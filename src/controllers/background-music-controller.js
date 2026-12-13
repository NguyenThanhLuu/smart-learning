import { randomUUID } from 'node:crypto';

import { BackgroundMusic, BackgroundMusicChunk } from '../models/BackgroundMusic.js';
import { ApiError } from '../utils/api-error.js';

const CHUNK_BYTES = 512 * 1024;
const MAX_TRACK_BYTES = 24 * 1024 * 1024;

function trackInfo(music) {
  return music?.trackId ? {
    trackId: music.trackId, name: music.name, size: music.size,
    chunkCount: music.chunkCount, chunkBytes: CHUNK_BYTES,
  } : null;
}

function validMp3(buffer) {
  return buffer.subarray(0, 3).toString() === 'ID3'
    || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
}

function musicBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  const value = data?.value?.();
  if (Buffer.isBuffer(value)) return value;
  throw new ApiError(500, 'Saved music could not be read.');
}

export async function getBackgroundMusic(request, response) {
  const music = await BackgroundMusic.findOne({ user: request.user._id }).lean();
  response.json({ data: trackInfo(music) });
}

export async function startBackgroundMusicUpload(request, response) {
  const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
  const size = request.body?.size;
  if (!name || name.length > 120 || !Number.isInteger(size) || size < 1 || size > MAX_TRACK_BYTES) {
    throw new ApiError(400, 'Choose an MP3 under 24 MB with a filename under 120 characters.');
  }
  const previous = await BackgroundMusic.findOne({ user: request.user._id }).lean();
  const trackId = randomUUID();
  const chunkCount = Math.ceil(size / CHUNK_BYTES);
  await BackgroundMusic.findOneAndUpdate({ user: request.user._id }, {
    $set: { pendingTrackId: trackId, pendingName: name, pendingSize: size, pendingChunkCount: chunkCount },
  }, { upsert: true, returnDocument: 'after' });
  if (previous?.pendingTrackId) {
    await BackgroundMusicChunk.deleteMany({ user: request.user._id, trackId: previous.pendingTrackId });
  }
  response.status(201).json({ data: { trackId, chunkBytes: CHUNK_BYTES, chunkCount } });
}

export async function uploadBackgroundMusicChunk(request, response) {
  const { trackId } = request.params;
  const index = Number(request.params.index);
  const music = await BackgroundMusic.findOne({ user: request.user._id }).lean();
  if (music?.pendingTrackId !== trackId || !Number.isInteger(index) || index < 0 || index >= music.pendingChunkCount) {
    throw new ApiError(404, 'Music upload was not found.');
  }
  const encoded = request.body?.data;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
    throw new ApiError(400, 'The MP3 chunk is invalid.');
  }
  const data = Buffer.from(encoded, 'base64');
  const expected = Math.min(CHUNK_BYTES, music.pendingSize - index * CHUNK_BYTES);
  if (data.length !== expected || (index === 0 && !validMp3(data))) {
    throw new ApiError(400, 'The MP3 chunk is invalid.');
  }
  await BackgroundMusicChunk.updateOne({ user: request.user._id, trackId, index },
    { $set: { data, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) } }, { upsert: true });
  response.status(204).end();
}

export async function completeBackgroundMusicUpload(request, response) {
  const { trackId } = request.params;
  const music = await BackgroundMusic.findOne({ user: request.user._id });
  if (music?.pendingTrackId !== trackId) throw new ApiError(404, 'Music upload was not found.');
  const chunks = await BackgroundMusicChunk.find({ user: request.user._id, trackId })
    .select('index data').sort({ index: 1 }).lean();
  if (chunks.length !== music.pendingChunkCount
    || chunks.some((chunk, index) => chunk.index !== index)
    || chunks.reduce((total, chunk) => total + musicBuffer(chunk.data).length, 0) !== music.pendingSize) {
    throw new ApiError(400, 'The MP3 upload is incomplete.');
  }
  const oldTrackId = music.trackId;
  music.trackId = trackId;
  music.name = music.pendingName;
  music.size = music.pendingSize;
  music.chunkCount = music.pendingChunkCount;
  music.pendingTrackId = undefined;
  music.pendingName = undefined;
  music.pendingSize = undefined;
  music.pendingChunkCount = undefined;
  await music.save();
  await BackgroundMusicChunk.updateMany({ user: request.user._id, trackId }, { $unset: { expiresAt: 1 } });
  if (oldTrackId) await BackgroundMusicChunk.deleteMany({ user: request.user._id, trackId: oldTrackId });
  response.json({ data: trackInfo(music) });
}

export async function getBackgroundMusicChunk(request, response) {
  const music = await BackgroundMusic.findOne({ user: request.user._id }).lean();
  const index = Number(request.params.index);
  if (!music?.trackId || music.trackId !== request.params.trackId
    || !Number.isInteger(index) || index < 0 || index >= music.chunkCount) {
    throw new ApiError(404, 'Music was not found.');
  }
  const chunk = await BackgroundMusicChunk.findOne({ user: request.user._id, trackId: music.trackId, index }).lean();
  if (!chunk) throw new ApiError(404, 'Music was not found.');
  response.type('audio/mpeg').send(musicBuffer(chunk.data));
}

export async function deleteBackgroundMusic(request, response) {
  await BackgroundMusic.deleteOne({ user: request.user._id });
  await BackgroundMusicChunk.deleteMany({ user: request.user._id });
  response.status(204).end();
}
