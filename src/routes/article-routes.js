import { Router } from "express";
import { addArticleComment, changeArticleComment } from "../controllers/text-comment-controller.js";
import { editCommentSchema } from "../schemas/request-schemas.js";

import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  updateArticle,
} from "../controllers/article-controller.js";
import rateLimit from "express-rate-limit";
import {
  askArticleSelection,
  explainSelection,
  getSavedArticleTranslation,
  translateArticleChunk,
  translateSegment,
} from "../controllers/article-ai-controller.js";
import { getYouTubeTranscript } from "../controllers/youtube-transcript-controller.js";
import { downloadPdfResource } from "../controllers/pdf-resource-controller.js";
import { punctuateYouTubeTranscript } from "../controllers/youtube-punctuation-controller.js";
import { generateArticleSpeech, generateTranslatedArticleSpeech } from "../controllers/speech-controller.js";
import {
  clearArticleNarrationProgress,
  saveArticleNarrationProgress,
  clearTranslatedNarrationProgress,
  saveTranslatedNarrationProgress,
  saveTranslatedReadingProgress,
} from "../controllers/article-narration-progress-controller.js";
import { validateBody } from "../middleware/validate-body.js";
import { requireFeature } from "../middleware/require-feature.js";
import {
  articleFullTranslationSchema,
  articleCommentSchema,
  articleTranslationSchema,
  createArticleSchema,
  updateArticleSchema,
  youtubeTranscriptSchema,
  articleSpeechSchema,
  articleNarrationProgressSchema,
  translatedReadingProgressSchema,
  articleSelectionQuestionSchema,
  youtubePunctuationSchema,
  pdfResourceSchema,
} from "../schemas/request-schemas.js";
import { asyncHandler } from "../utils/async-handler.js";

const router = Router();
const translationLimit = rateLimit({
  windowMs: 60_000,
  limit: 200,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
const questionLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

router.post(
  "/youtube-transcript",
  validateBody(youtubeTranscriptSchema),
  asyncHandler(getYouTubeTranscript),
);
router.post(
  "/pdf-resource",
  validateBody(pdfResourceSchema),
  asyncHandler(downloadPdfResource),
);
router.post(
  "/youtube-transcript/punctuate",
  translationLimit,
  validateBody(youtubePunctuationSchema),
  asyncHandler(punctuateYouTubeTranscript),
);

router.post("/:id/comments", validateBody(articleCommentSchema), asyncHandler(addArticleComment));
router.route("/:id/comments/:commentId")
  .patch(validateBody(editCommentSchema), asyncHandler(changeArticleComment))
  .delete(asyncHandler(changeArticleComment));
router.post(
  "/:id/explain",
  translationLimit,
  validateBody(articleTranslationSchema),
  asyncHandler(explainSelection),
);
router.post(
  "/:id/ask-selection",
  requireFeature("writingTutor"),
  questionLimit,
  validateBody(articleSelectionQuestionSchema),
  asyncHandler(askArticleSelection),
);
router.post(
  "/:id/translate",
  translationLimit,
  validateBody(articleTranslationSchema),
  asyncHandler(translateSegment),
);
router.get(
  "/:id/translation",
  requireFeature("fullArticleTranslation"),
  asyncHandler(getSavedArticleTranslation),
);
router.post(
  "/:id/translate-full",
  requireFeature("fullArticleTranslation"),
  translationLimit,
  validateBody(articleFullTranslationSchema),
  asyncHandler(translateArticleChunk),
);
router.post(
  "/:id/read-aloud",
  requireFeature("articleReadAloud"),
  translationLimit,
  validateBody(articleSpeechSchema),
  asyncHandler(generateArticleSpeech),
);
router.post(
  "/:id/translated-read-aloud",
  requireFeature("fullArticleTranslation"),
  translationLimit,
  validateBody(articleSpeechSchema),
  asyncHandler(generateTranslatedArticleSpeech),
);
router.patch(
  "/:id/translated-reading-progress",
  requireFeature("fullArticleTranslation"),
  validateBody(translatedReadingProgressSchema),
  asyncHandler(saveTranslatedReadingProgress),
);
router.patch(
  "/:id/translated-narration-progress",
  requireFeature("fullArticleTranslation"),
  validateBody(articleNarrationProgressSchema),
  asyncHandler(saveTranslatedNarrationProgress),
);
router.delete(
  "/:id/translated-narration-progress",
  requireFeature("fullArticleTranslation"),
  asyncHandler(clearTranslatedNarrationProgress),
);
router.patch(
  "/:id/narration-progress",
  requireFeature("articleReadAloud"),
  validateBody(articleNarrationProgressSchema),
  asyncHandler(saveArticleNarrationProgress),
);
router.delete(
  "/:id/narration-progress",
  requireFeature("articleReadAloud"),
  asyncHandler(clearArticleNarrationProgress),
);

router
  .route("/")
  .get(asyncHandler(listArticles))
  .post(validateBody(createArticleSchema), asyncHandler(createArticle));
router
  .route("/:id")
  .get(asyncHandler(getArticle))
  .patch(validateBody(updateArticleSchema), asyncHandler(updateArticle))
  .delete(asyncHandler(deleteArticle));

export default router;
