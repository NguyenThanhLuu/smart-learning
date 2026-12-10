import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { suggestVocabulary } from '../controllers/vocabulary-ai-controller.js';

import {
  createVocabulary,
  deleteVocabulary,
  findVocabularyByName,
  getVocabularySpeech,
  listVocabulary,
  prepareVocabularySpeech,
  updateVocabulary,
} from '../controllers/vocabulary-controller.js';
import { asyncHandler } from '../utils/async-handler.js';
import { validateBody } from '../middleware/validate-body.js';
import {
  createVocabularySchema,
  updateVocabularySchema,
  vocabularySuggestionSchema,
} from '../schemas/request-schemas.js';

const router = Router();
const suggestionLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router
  .route('/')
  .get(asyncHandler(listVocabulary))
  .post(validateBody(createVocabularySchema), asyncHandler(createVocabulary));
router.get('/search', asyncHandler(findVocabularyByName));
router.post('/suggest', suggestionLimit, validateBody(vocabularySuggestionSchema), asyncHandler(suggestVocabulary));
router.route('/:id/speech').get(asyncHandler(getVocabularySpeech)).post(asyncHandler(prepareVocabularySpeech));
router
  .route('/:id')
  .patch(validateBody(updateVocabularySchema), asyncHandler(updateVocabulary))
  .delete(asyncHandler(deleteVocabulary));

export default router;
