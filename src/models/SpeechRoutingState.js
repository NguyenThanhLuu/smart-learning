import mongoose from 'mongoose';

const speechRoutingStateSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  sequence: { type: Number, default: 0 },
  blockedUntil: { type: Map, of: Date, default: {} },
});

export const SpeechRoutingState = mongoose.model('SpeechRoutingState', speechRoutingStateSchema);
