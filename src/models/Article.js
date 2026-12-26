import mongoose from 'mongoose';
import { textCommentSchema } from './TextComment.js';

const narrationProgressSchema = new mongoose.Schema({
  queueIndex: { type: Number, required: true, min: 0 },
  text: { type: String, required: true, maxlength: 14000 },
  audioId: { type: String, maxlength: 64 },
  provider: { type: String, enum: ['gemini', 'edge', 'browser'] },
  edgeText: { type: String, maxlength: 1200 },
  offsetSeconds: { type: Number, required: true, min: 0 },
  segmentIndex: { type: Number, min: 0 },
  audioStartSegmentIndex: { type: Number, min: 0 },
  sourceHash: { type: String, required: true },
}, { _id: false });

const articleSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 500,
    },
    normalizedTitle: { type: String },
    comments: { type: [textCommentSchema], default: [] },
    content: {
      type: String,
      required: true,
      validate: {
        validator: (value) => value.trim().length > 0,
        message: 'Article content is required.',
      },
    },
    highlightTo: {
      type: String,
      trim: true,
      default: '',
      maxlength: 50,
    },
    narrationProgress: { type: narrationProgressSchema, default: null },
    translatedNarrationProgress: { type: narrationProgressSchema, default: null },
    translatedReadingProgress: {
      type: new mongoose.Schema({
        segmentIndex: { type: Number, required: true, min: 0 },
        sourceHash: { type: String, required: true },
      }, { _id: false }),
      default: null,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    legacyId: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

articleSchema.index({ user: 1, createdAt: -1 });
articleSchema.index({ user: 1, normalizedTitle: 1 }, {
  unique: true,
  partialFilterExpression: { normalizedTitle: { $type: 'string' } },
});
articleSchema.index({ legacyId: 1 }, { unique: true, sparse: true });

export const Article = mongoose.model('Article', articleSchema);
