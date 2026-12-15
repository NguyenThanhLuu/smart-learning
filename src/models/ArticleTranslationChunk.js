import mongoose from 'mongoose';

const articleTranslationChunkSchema = new mongoose.Schema({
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
  sourceHash: {
    type: String,
    required: true,
  },
  languageCode: {
    type: String,
  },
  cursor: {
    type: Number,
    required: true,
    min: 0,
  },
  text: {
    type: String,
    required: true,
    trim: true,
  },
}, { timestamps: true });

articleTranslationChunkSchema.index(
  { article: 1, sourceHash: 1, cursor: 1 },
  { unique: true },
);

export const ArticleTranslationChunk = mongoose.model(
  'ArticleTranslationChunk',
  articleTranslationChunkSchema,
);
