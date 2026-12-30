import mongoose from 'mongoose';

import { normalizeUserName } from '../utils/user-name.js';
import { DEFAULT_GEMINI_TTS_VOICE, GEMINI_TTS_VOICES } from '../utils/gemini-tts-voices.js';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    normalizedName: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    codeHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['admin', 'user'],
      default: 'user',
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
    permissions: {
      writingTutor: { type: Boolean, default: false },
      speakingTutor: { type: Boolean, default: false },
      liveInterpreter: { type: Boolean, default: false },
      fullArticleTranslation: { type: Boolean, default: false },
      articleReadAloud: { type: Boolean, default: false },
    },
    learningPreferences: {
      geminiTtsVoice: { type: String, enum: GEMINI_TTS_VOICES, default: DEFAULT_GEMINI_TTS_VOICE },
      edgeEnglishSpeechRate: { type: Number, min: 0, max: 1.5, default: 1 },
      edgeVietnameseSpeechRate: { type: Number, min: 0, max: 1.5, default: 1 },
      edgeEnglishVoice: { type: String, enum: ['en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-ChristopherNeural'], default: 'en-US-AriaNeural' },
      edgeVietnameseVoice: { type: String, enum: ['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural'], default: 'vi-VN-HoaiMyNeural' },
      nativeLanguage: { type: String, enum: ['vi', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh', 'th', 'id', 'ar', 'hi'], default: 'vi' },
      backgroundMusicEnabled: { type: Boolean, default: false },
      backgroundMusicVolume: { type: Number, min: 0, max: 1, default: 0.2 },
    },
    tokenVersion: {
      type: Number,
      default: 0,
      required: true,
      min: 0,
    },
    legacyId: {
      type: String,
      trim: true,
    },
    lastSeenAt: Date,
  },
  { timestamps: true }
);

userSchema.pre('validate', function normalizeNameBeforeValidation() {
  this.normalizedName = normalizeUserName(this.name);
});

userSchema.index({ legacyId: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, createdAt: -1 });

export const User = mongoose.model('User', userSchema);
