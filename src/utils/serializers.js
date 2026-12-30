import { createHash } from 'node:crypto';
import { detectSpeechLanguage } from './speech-language.js';
import { DEFAULT_GEMINI_TTS_VOICE, GEMINI_TTS_VOICES } from './gemini-tts-voices.js';

function asObject(document) {
  return typeof document?.toObject === 'function'
    ? document.toObject()
    : document;
}

function asId(value) {
  if (!value) return null;
  return (value._id || value).toString();
}

function asIsoDate(value) {
  return value instanceof Date ? value.toISOString() : value;
}

export function serializeUser(user) {
  const value = asObject(user);

  return {
    id: asId(value),
    name: value.name,
    role: value.role || 'user',
    isActive: value.isActive !== false,
    learningPreferences: {
      geminiTtsVoice: GEMINI_TTS_VOICES.includes(value.learningPreferences?.geminiTtsVoice)
        ? value.learningPreferences.geminiTtsVoice : DEFAULT_GEMINI_TTS_VOICE,
      edgeEnglishSpeechRate: value.learningPreferences?.edgeEnglishSpeechRate ?? 1,
      edgeVietnameseSpeechRate: value.learningPreferences?.edgeVietnameseSpeechRate ?? 1,
      edgeEnglishVoice: value.learningPreferences?.edgeEnglishVoice ?? 'en-US-AriaNeural',
      edgeVietnameseVoice: value.learningPreferences?.edgeVietnameseVoice ?? 'vi-VN-HoaiMyNeural',
      nativeLanguage: value.learningPreferences?.nativeLanguage ?? 'vi',
      backgroundMusicEnabled: value.learningPreferences?.backgroundMusicEnabled ?? false,
      backgroundMusicVolume: value.learningPreferences?.backgroundMusicVolume ?? 0.2,
    },
    permissions: {
      writingTutor: value.role === 'admin' || value.permissions?.writingTutor === true,
      speakingTutor: value.role === 'admin' || value.permissions?.speakingTutor === true,
      liveInterpreter: value.role === 'admin' || value.permissions?.liveInterpreter === true,
      fullArticleTranslation: value.role === 'admin' || value.permissions?.fullArticleTranslation === true,
      articleReadAloud: value.role === 'admin' || value.permissions?.articleReadAloud === true,
    },
    created_at: asIsoDate(value.createdAt),
    updated_at: asIsoDate(value.updatedAt),
  };
}

export function serializeVocabulary(vocabulary) {
  const value = asObject(vocabulary);

  return {
    id: asId(value),
    name: value.name,
    pronounce: value.pronounce,
    meaning: value.meaning,
    timesReviewed: value.timesReviewed,
    reviewDate: value.reviewDate,
    lastReviewedAt: asIsoDate(value.lastReviewedAt),
    userId: asId(value.user),
    created_at: asIsoDate(value.createdAt),
    updated_at: asIsoDate(value.updatedAt),
  };
}

function serializeArticleMetadata(value) {
  return {
    id: asId(value),
    title: value.title,
    highlightTo: value.highlightTo,
    userId: asId(value.user),
    created_at: asIsoDate(value.createdAt),
    updated_at: asIsoDate(value.updatedAt),
  };
}

export function serializeTextComment(comment) {
  const { source, start, quote, body, createdAt } = comment;
  return { id: asId(comment), source, start, quote, body, createdAt: asIsoDate(createdAt) };
}

export function serializeArticle(article) {
  const value = asObject(article);
  const populatedUser = value.user?._id ? value.user : null;
  const progress = value.narrationProgress;
  const sourceHash = typeof value.content === 'string'
    ? createHash('sha256').update(value.content).digest('hex')
    : null;

  return {
    ...serializeArticleMetadata(value),
    content: value.content,
    comments: (value.comments || []).map(serializeTextComment),
    speechLanguage: detectSpeechLanguage(value.content),
    narrationProgress: progress?.sourceHash === sourceHash
      ? { queueIndex: progress.queueIndex, text: progress.text, offsetSeconds: progress.offsetSeconds,
        ...(progress.segmentIndex != null ? { segmentIndex: progress.segmentIndex } : {}),
        ...(progress.audioStartSegmentIndex != null ? { audioStartSegmentIndex: progress.audioStartSegmentIndex } : {}),
        ...(progress.audioId ? { audioId: progress.audioId } : {}),
        ...(progress.provider ? { provider: progress.provider } : {}),
        ...(progress.edgeText ? { edgeText: progress.edgeText } : {}) }
      : null,
    ...(populatedUser ? { users: serializeUser(populatedUser) } : {}),
  };
}

export function serializeArticleSummary(article) {
  const value = asObject(article);
  return { ...serializeArticleMetadata(value), preview: value.preview };
}
