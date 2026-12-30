import { z } from 'zod';
import { GEMINI_TTS_VOICES } from '../utils/gemini-tts-voices.js';

const usernameSchema = z
  .string()
  .trim()
  .min(1, 'Username is required.')
  .max(100, 'Username must not exceed 100 characters.');

const passcodeSchema = z
  .string()
  .trim()
  .min(6, 'Passcode must contain at least 6 characters.')
  .max(128, 'Passcode must not exceed 128 characters.');

export const loginSchema = z.object({
  code: passcodeSchema,
});

export const userAccountSchema = z
  .object({
    name: usernameSchema,
    code: passcodeSchema,
    confirmCode: z.string().trim().min(1, 'Please confirm the passcode.'),
  })
  .refine(({ code, confirmCode }) => code === confirmCode, {
    message: 'Passcode confirmation does not match.',
    path: ['confirmCode'],
  });

export const learningPreferencesSchema = z.object({
  geminiTtsVoice: z.enum(GEMINI_TTS_VOICES).optional(),
  edgeEnglishSpeechRate: z.number().finite().min(0).max(1.5),
  edgeVietnameseSpeechRate: z.number().finite().min(0).max(1.5),
  edgeEnglishVoice: z.enum(['en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-ChristopherNeural']).optional(),
  edgeVietnameseVoice: z.enum(['vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural']).optional(),
  nativeLanguage: z.enum(['vi', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh', 'th', 'id', 'ar', 'hi']),
  backgroundMusicEnabled: z.boolean().optional(),
  backgroundMusicVolume: z.number().finite().min(0).max(1).optional(),
});

const articleTitleSchema = z
  .string()
  .trim()
  .min(1, 'Article title is required.')
  .max(500, 'Article title must not exceed 500 characters.');

export const createArticleSchema = z.object({
  title: articleTitleSchema,
  content: z
    .string()
    .refine((value) => value.trim().length > 0, 'Article content is required.'),
});

export const updateArticleSchema = z.object({
  title: articleTitleSchema.optional(),
  highlightTo: z.string().max(50).optional(),
}).strict().refine(
  ({ title, highlightTo }) => (title === undefined) !== (highlightTo === undefined),
  'Provide either title or highlightTo.',
);

export const youtubeTranscriptSchema = z.object({
  url: z.string().trim().min(1, 'A YouTube URL is required.').max(2000),
});

export const pdfResourceSchema = z.object({
  url: z.url({ protocol: /^https$/ }).max(2000),
});

export const youtubePunctuationSchema = z.object({
  content: z.string().trim().min(1).max(6000),
  previousContext: z.string().max(500).optional(),
  nextContext: z.string().max(500).optional(),
});

export const articleTranslationSchema = z.object({
  text: z.string().trim().min(1).max(6000),
  segment: z.string().trim().min(1).max(6000),
});

const selectionQuestionFields = {
  question: z.string().trim().min(1, 'Write a question first.').max(1000),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    text: z.string().trim().min(1).max(2000),
  })).max(8),
};

export const articleSelectionQuestionSchema = articleTranslationSchema.extend(selectionQuestionFields);

export const articleCommentSchema = z.object({
  start: z.number().int().nonnegative(),
  quote: z.string().trim().min(1).max(6000),
  body: z.string().trim().min(1, 'Write a comment first.').max(2000),
}).strict();

export const editCommentSchema = articleCommentSchema.pick({ body: true });



export const writingCommentSchema = articleCommentSchema.extend({
  messageId: z.string().regex(/^[a-f\d]{24}$/i),
  source: z.string().regex(/^(text|correctedAnswer|correction:\d{1,3})$/),
});

export const articleFullTranslationSchema = z.object({
  cursor: z.number().int().min(0).max(2000),
});

export const userPermissionsSchema = z.object({
  writingTutor: z.boolean(),
  speakingTutor: z.boolean().optional(),
  liveInterpreter: z.boolean().optional(),
  fullArticleTranslation: z.boolean(),
  articleReadAloud: z.boolean().optional(),
});

export const speechSchema = z.object({
  text: z.string().trim().min(1).max(1200),
  language: z.enum(['en-US', 'vi-VN', 'es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'ja-JP', 'ko-KR', 'zh-CN', 'th-TH', 'id-ID', 'ar-SA', 'hi-IN']).optional(),
  voice: z.enum([
    'en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-ChristopherNeural',
    'vi-VN-HoaiMyNeural', 'vi-VN-NamMinhNeural', 'es-ES-ElviraNeural', 'fr-FR-DeniseNeural',
    'de-DE-KatjaNeural', 'pt-BR-FranciscaNeural', 'ja-JP-NanamiNeural', 'ko-KR-SunHiNeural',
    'zh-CN-XiaoxiaoNeural', 'th-TH-PremwadeeNeural', 'id-ID-GadisNeural', 'ar-SA-ZariyahNeural',
    'hi-IN-SwaraNeural',
  ]).optional(),
});

export const articleSpeechSchema = speechSchema.extend({
  geminiTtsVoice: z.enum(GEMINI_TTS_VOICES).optional(),
  text: z.string().trim().min(1).max(14000),
  cachedOnly: z.boolean().optional(),
  stream: z.boolean().optional(),
  fallbackOnly: z.boolean().optional(),
  edgeOnly: z.boolean().optional(),
}).refine((value) => value.stream || value.text.length <= 1200, 'The speech section is too long.')
  .refine((value) => !(value.stream && value.edgeOnly), 'Choose one speech mode.')
  .refine((value) => !value.fallbackOnly || value.stream, 'Fallback narration requires streaming.');

export const articleNarrationProgressSchema = z.object({
  queueIndex: z.number().int().min(0),
  text: z.string().trim().min(1).max(14000),
  audioId: z.string().regex(/^[a-f\d]{64}$/i).optional(),
  provider: z.enum(['gemini', 'edge', 'browser']).optional(),
  edgeText: z.string().trim().min(1).max(1200).optional(),
  offsetSeconds: z.number().finite().min(0),
  segmentIndex: z.number().int().min(0).optional(),
  audioStartSegmentIndex: z.number().int().min(0).optional(),
});

export const translatedReadingProgressSchema = z.object({
  segmentIndex: z.number().int().nonnegative(),
  text: z.string().trim().min(1).max(14000),
}).strict();

export const vocabularySuggestionSchema = z.object({
  name: z.string().trim().min(1).max(200),
});

export const writingSessionSchema = z.object({
  topic: z.string().trim().min(1).max(40).optional(),
  subject: z.string().trim().min(3, 'Describe what you want to write about.').max(120).optional(),
}).refine((value) => Boolean(value.topic) !== Boolean(value.subject), {
  message: 'Choose a topic or enter a writing subject.',
});

export const speakingSessionSchema = z.object({
  topic: z.string().trim().min(1).max(40).optional(),
});

export const conversationTitleSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

export const speakingTurnSchema = z.object({
  eventId: z.string().uuid(),
  learnerText: z.string().trim().max(2000),
  tutorText: z.string().trim().max(3000),
  outcome: z.enum(['live', 'greeting', 'pass', 'correction', 'clarification', 'unclear']),
  correctedSentence: z.string().trim().max(1000).default(''),
  explanationVi: z.string().trim().max(1600).default(''),
}).refine((turn) => turn.tutorText || (turn.outcome === 'live' && turn.learnerText), {
  message: 'The speaking turn has no transcript.',
});

export const writingMessageSchema = z.object({
  text: z.string().trim().min(1, 'Write a message first.').max(1000, 'Keep your message under 1000 characters.'),
  dayStart: z.iso.datetime().optional(),
  dayEnd: z.iso.datetime().optional(),
});

export const writingSelectionSchema = z.object({
  messageId: z.string().trim().min(1).max(50),
  text: z.string().trim().min(1).max(200),
});

export const writingSelectionQuestionSchema = writingSelectionSchema.extend(selectionQuestionFields);

const vocabularyFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Vocabulary name is required.')
    .max(200, 'Vocabulary name must not exceed 200 characters.'),
  pronounce: z
    .string()
    .trim()
    .min(1, 'Vocabulary pronunciation is required.')
    .max(500, 'Vocabulary pronunciation must not exceed 500 characters.'),
  meaning: z
    .string()
    .trim()
    .min(1, 'Vocabulary meaning is required.')
    .max(2000, 'Vocabulary meaning must not exceed 2000 characters.'),
});

export const createVocabularySchema = vocabularyFieldsSchema.extend({
  timesReviewed: z.number().int().nonnegative().optional().default(0),
  reviewDate: z.string().trim().min(1, 'Vocabulary review date is required.'),
});

const reviewVocabularySchema = z.object({
  reviewDate: z.string().trim().min(1, 'Vocabulary review date is required.'),
  timesReviewed: z.number().int().nonnegative(),
});

export const updateVocabularySchema = z.union([
  vocabularyFieldsSchema,
  reviewVocabularySchema,
]);
