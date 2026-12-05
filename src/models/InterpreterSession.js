import mongoose from 'mongoose';

const segmentSchema = new mongoose.Schema({
  eventId: { type: String, required: true },
  sourceLanguage: { type: String, required: true },
  targetLanguage: { type: String, required: true },
  original: { type: String, default: '', maxlength: 2400 },
  translation: { type: String, default: '', maxlength: 2400 },
  createdAt: { type: Date, default: Date.now },
}, { _id: false });

const sessionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, default: '', trim: true, maxlength: 120 },
  languages: { type: [String], required: true },
  segments: { type: [segmentSchema], default: [] },
}, { timestamps: true });

sessionSchema.index({ user: 1, updatedAt: -1 });

export const InterpreterSession = mongoose.model('InterpreterSession', sessionSchema);
