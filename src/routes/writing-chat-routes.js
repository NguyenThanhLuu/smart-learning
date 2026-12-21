import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { addWritingComment, changeWritingComment } from '../controllers/text-comment-controller.js';
import { editCommentSchema } from '../schemas/request-schemas.js';
import { askWritingSelection, createWritingSession, explainWritingSelection, getWritingSession, listWritingSessions, listWritingTopics, sendWritingMessage, writingHistory } from '../controllers/writing-chat-controller.js';
import { requireFeature } from '../middleware/require-feature.js';
import { validateBody } from '../middleware/validate-body.js';
import { conversationTitleSchema, writingCommentSchema, writingMessageSchema, writingSelectionQuestionSchema, writingSelectionSchema, writingSessionSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();
const messageLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
const selectionLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  keyGenerator: (request) => request.user._id.toString(),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.use(requireFeature('writingTutor'));
router.get('/topics', listWritingTopics);
router.route('/sessions')
  .get(asyncHandler(listWritingSessions))
  .post(validateBody(writingSessionSchema), asyncHandler(createWritingSession))
  .delete(asyncHandler(writingHistory.clear));
router.route('/sessions/:id')
  .get(asyncHandler(getWritingSession))
  .patch(validateBody(conversationTitleSchema), asyncHandler(writingHistory.rename))
  .delete(asyncHandler(writingHistory.remove));
router.post('/sessions/:id/messages', messageLimit, validateBody(writingMessageSchema), asyncHandler(sendWritingMessage));
router.post('/sessions/:id/comments', validateBody(writingCommentSchema), asyncHandler(addWritingComment));
router.route('/sessions/:id/messages/:messageId/comments/:commentId')
  .patch(validateBody(editCommentSchema), asyncHandler(changeWritingComment))
  .delete(asyncHandler(changeWritingComment));
router.post('/sessions/:id/explain', selectionLimit, validateBody(writingSelectionSchema), asyncHandler(explainWritingSelection));
router.post('/sessions/:id/ask-selection', messageLimit, validateBody(writingSelectionQuestionSchema), asyncHandler(askWritingSelection));

export default router;
