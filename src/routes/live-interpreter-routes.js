import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

import {
  createInterpreterSession, getInterpreterSession, getInterpreterTokens, interpreterHistory,
  listInterpreterLanguages, listInterpreterSessions, saveInterpreterSegment,
} from '../controllers/live-interpreter-controller.js';
import { requireFeature } from '../middleware/require-feature.js';
import { validateBody } from '../middleware/validate-body.js';
import { conversationTitleSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';
import { isInterpreterPair } from '../utils/interpreter-languages.js';

const router = Router();
const perUser = (limit) => rateLimit({
  windowMs: 60_000, limit, keyGenerator: (request) => request.user._id.toString(), standardHeaders: 'draft-7', legacyHeaders: false,
});
const language = z.string().trim().min(2).max(12);
const session = z.object({ languages: z.tuple([language, language]).refine(isInterpreterPair, 'Choose two different supported languages.') });
const segment = z.object({
  eventId: z.string().uuid(), sourceLanguage: language, targetLanguage: language,
  original: z.string().trim().max(2400), translation: z.string().trim().max(2400),
}).refine(({ sourceLanguage, targetLanguage, original, translation }) =>
  isInterpreterPair([sourceLanguage, targetLanguage]) && Boolean(original || translation), 'Provide a transcript for a valid interpretation direction.');

router.use(requireFeature('liveInterpreter'));
router.get('/languages', listInterpreterLanguages);
router.route('/sessions')
  .get(asyncHandler(listInterpreterSessions))
  .post(perUser(10), validateBody(session), asyncHandler(createInterpreterSession))
  .delete(asyncHandler(interpreterHistory.clear));
router.route('/sessions/:id')
  .get(asyncHandler(getInterpreterSession))
  .patch(validateBody(conversationTitleSchema), asyncHandler(interpreterHistory.rename))
  .delete(asyncHandler(interpreterHistory.remove));
router.post('/sessions/:id/tokens', perUser(6), asyncHandler(getInterpreterTokens));
router.post('/sessions/:id/segments', perUser(80), validateBody(segment), asyncHandler(saveInterpreterSegment));

export default router;
