import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createWritingSession, getWritingSession, listWritingSessions, listWritingTopics, sendWritingMessage } from '../controllers/writing-chat-controller.js';
import { requireRole } from '../middleware/require-role.js';
import { validateBody } from '../middleware/validate-body.js';
import { writingMessageSchema, writingSessionSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();
const messageLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.use(requireRole('admin'));
router.get('/topics', listWritingTopics);
router.route('/sessions')
  .get(asyncHandler(listWritingSessions))
  .post(validateBody(writingSessionSchema), asyncHandler(createWritingSession));
router.get('/sessions/:id', asyncHandler(getWritingSession));
router.post('/sessions/:id/messages', messageLimit, validateBody(writingMessageSchema), asyncHandler(sendWritingMessage));

export default router;
