import mongoose from 'mongoose';

const articleNarrationChunkSchema = new mongoose.Schema({
  article: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Article',
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  sourceHash: { type: String, required: true },
  textHash: { type: String, required: true },
  audio: { type: Buffer, required: true },
  byteLength: { type: Number, required: true, min: 1 },
}, { timestamps: true });

articleNarrationChunkSchema.index(
  { article: 1, user: 1, sourceHash: 1, textHash: 1 },
  { unique: true },
);
articleNarrationChunkSchema.index({ createdAt: 1 });

export const ArticleNarrationChunk = mongoose.model(
  'ArticleNarrationChunk',
  articleNarrationChunkSchema,
);
