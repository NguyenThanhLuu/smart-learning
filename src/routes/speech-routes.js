import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { generateSpeech } from '../controllers/speech-controller.js';
import { validateBody } from '../middleware/validate-body.js';
import { speechSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();
router.post('/', rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: (request) => request.user._id.toString(), standardHeaders: 'draft-7', legacyHeaders: false }), validateBody(speechSchema), asyncHandler(generateSpeech));
export default router;
