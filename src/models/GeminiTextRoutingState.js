import mongoose from 'mongoose';

const geminiTextRoutingStateSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  sequence: { type: Number, default: 0 },
  blockedUntil: { type: Map, of: Date, default: {} },
});

export const GeminiTextRoutingState = mongoose.model('GeminiTextRoutingState', geminiTextRoutingStateSchema);
