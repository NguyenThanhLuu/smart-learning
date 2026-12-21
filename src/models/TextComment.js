import mongoose from 'mongoose';

export const textCommentSchema = new mongoose.Schema({
  source: { type: String, required: true },
  start: { type: Number, required: true, min: 0 },
  quote: { type: String, required: true, maxlength: 6000 },
  body: { type: String, required: true, trim: true, maxlength: 2000 },
  createdAt: { type: Date, default: Date.now },
});
