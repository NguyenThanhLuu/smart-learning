import mongoose from 'mongoose';

const backgroundMusicSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  trackId: String,
  name: String,
  size: Number,
  chunkCount: Number,
  pendingTrackId: String,
  pendingName: String,
  pendingSize: Number,
  pendingChunkCount: Number,
}, { timestamps: true });

const backgroundMusicChunkSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  trackId: { type: String, required: true },
  index: { type: Number, required: true },
  data: { type: Buffer, required: true },
  expiresAt: Date,
}, { timestamps: true });

backgroundMusicChunkSchema.index({ user: 1, trackId: 1, index: 1 }, { unique: true });
backgroundMusicChunkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const BackgroundMusic = mongoose.model('BackgroundMusic', backgroundMusicSchema);
export const BackgroundMusicChunk = mongoose.model('BackgroundMusicChunk', backgroundMusicChunkSchema);
