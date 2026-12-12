import mongoose from 'mongoose';

const vocabularySpeechSchema = new mongoose.Schema({
  vocabulary: { type: mongoose.Schema.Types.ObjectId, ref: 'Vocabulary', required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  textHash: { type: String, required: true },
  audio: { type: Buffer, required: true },
  mimeType: { type: String, enum: ['audio/wav', 'audio/mpeg'], default: 'audio/wav' },
  edgeFormat: { type: String },
  edgeVoice: { type: String },
}, { timestamps: true });

export const VocabularySpeech = mongoose.model('VocabularySpeech', vocabularySpeechSchema);
