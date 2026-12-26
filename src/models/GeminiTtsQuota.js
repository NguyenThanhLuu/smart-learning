import mongoose from 'mongoose';

export const GeminiTtsQuota = mongoose.model('GeminiTtsQuota', new mongoose.Schema({
  _id: String,
  day: String,
  dayRequests: { type: Number, default: 0 },
  recent: { type: [{ id: String, at: Number, tokens: Number, _id: false }], default: [] },
  blockedUntil: { type: Number, default: 0 },
}));
