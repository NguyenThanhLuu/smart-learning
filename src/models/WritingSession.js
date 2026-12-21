import mongoose from 'mongoose';
import { textCommentSchema } from './TextComment.js';

const correctionSchema = new mongoose.Schema({
  original: { type: String, required: true, maxlength: 400 },
  suggestion: { type: String, required: true, maxlength: 400 },
  explanation: { type: String, required: true, maxlength: 700 },
}, { _id: false });

const messageSchema = new mongoose.Schema({
  role: { type: String, enum: ['user', 'assistant'], required: true },
  text: { type: String, required: true, maxlength: 12000 },
  comments: { type: [textCommentSchema], default: [] },
  corrections: { type: [correctionSchema], default: [] },
  needsRewrite: { type: Boolean, default: false },
  correctedAnswer: { type: String, default: '', maxlength: 2000 },
  rewriteSourceText: { type: String, default: '', maxlength: 1000 },
  pendingQuestion: { type: String, default: '', maxlength: 1000 },
  answerInEnglish: { type: Boolean, default: false },
}, { _id: true, timestamps: true });

const writingSessionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  topic: { type: String, required: true },
  subject: { type: String, default: '', trim: true, maxlength: 120 },
  title: { type: String, default: '', trim: true, maxlength: 120 },
  revision: { type: Number, default: 0 },
  messages: { type: [messageSchema], default: [] },
}, { timestamps: true });

writingSessionSchema.index({ user: 1, updatedAt: -1 });

export const WritingSession = mongoose.model('WritingSession', writingSessionSchema);
