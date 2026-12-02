import { Router } from "express";

import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  updateArticle,
} from "../controllers/article-controller.js";
import rateLimit from "express-rate-limit";
import {
  explainSelection,
  getSavedArticleTranslation,
  translateArticleChunk,
  translateSegment,
} from "../controllers/article-ai-controller.js";
import { getYouTubeTranscript } from "../controllers/youtube-transcript-controller.js";
import { validateBody } from "../middleware/validate-body.js";
import { requireRole } from "../middleware/require-role.js";
import {
  articleFullTranslationSchema,
  articleTranslationSchema,
  createArticleSchema,
  youtubeTranscriptSchema,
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

router.post(
  "/youtube-transcript",
  validateBody(youtubeTranscriptSchema),
  asyncHandler(getYouTubeTranscript),
);

router.post(
  "/:id/explain",
  translationLimit,
  validateBody(articleTranslationSchema),
  asyncHandler(explainSelection),
);
router.post(
  "/:id/translate",
  translationLimit,
  validateBody(articleTranslationSchema),
  asyncHandler(translateSegment),
);
router.get(
  "/:id/translation",
  requireRole("admin"),
  asyncHandler(getSavedArticleTranslation),
);
router.post(
  "/:id/translate-full",
  requireRole("admin"),
  translationLimit,
  validateBody(articleFullTranslationSchema),
  asyncHandler(translateArticleChunk),
);

router
  .route("/")
  .get(asyncHandler(listArticles))
  .post(validateBody(createArticleSchema), asyncHandler(createArticle));
router
  .route("/:id")
  .get(asyncHandler(getArticle))
  .patch(asyncHandler(updateArticle))
  .delete(asyncHandler(deleteArticle));

export default router;
