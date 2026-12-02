import { Router } from 'express';

import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  updateArticle,
} from '../controllers/article-controller.js';
import rateLimit from 'express-rate-limit';
import { explainSelection, translateSegment } from '../controllers/article-ai-controller.js';
import { validateBody } from '../middleware/validate-body.js';
import { articleTranslationSchema, createArticleSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();
const translationLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.post('/:id/explain', translationLimit, validateBody(articleTranslationSchema), asyncHandler(explainSelection));
router.post('/:id/translate', translationLimit, validateBody(articleTranslationSchema), asyncHandler(translateSegment));

router
  .route('/')
  .get(asyncHandler(listArticles))
  .post(validateBody(createArticleSchema), asyncHandler(createArticle));
router
  .route('/:id')
  .get(asyncHandler(getArticle))
  .patch(asyncHandler(updateArticle))
  .delete(asyncHandler(deleteArticle));

export default router;
