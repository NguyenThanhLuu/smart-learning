import mongoose from 'mongoose';

const vocabularySpeechSchema = new mongoose.Schema({
  vocabulary: { type: mongoose.Schema.Types.ObjectId, ref: 'Vocabulary', required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  textHash: { type: String, required: true },
  status: { type: String, enum: ['pending', 'processing', 'ready', 'failed'], default: 'pending' },
  audio: { type: Buffer },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date },
}, { timestamps: true });

vocabularySpeechSchema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1 });

export const VocabularySpeech = mongoose.model('VocabularySpeech', vocabularySpeechSchema);
