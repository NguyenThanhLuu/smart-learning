import mongoose from 'mongoose';

const turnSchema = new mongoose.Schema({
  eventId: { type: String, required: true },
  learnerText: { type: String, default: '', maxlength: 2000 },
  tutorText: { type: String, default: '', maxlength: 3000 },
  outcome: { type: String, enum: ['live', 'greeting', 'pass', 'correction', 'clarification', 'unclear'], required: true },
  correctedSentence: { type: String, default: '', maxlength: 1000 },
  explanationVi: { type: String, default: '', maxlength: 1600 },
}, { _id: false, timestamps: true });

const speakingSessionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  topic: { type: String, required: true },
  title: { type: String, default: '', trim: true, maxlength: 120 },
  pendingCorrection: { type: String, default: '', maxlength: 1000 },
  turns: { type: [turnSchema], default: [] },
}, { timestamps: true });

speakingSessionSchema.index({ user: 1, updatedAt: -1 });

export const SpeakingSession = mongoose.model('SpeakingSession', speakingSessionSchema);
