import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { assessSpeakingTurn, createSpeakingSession, getSpeakingSession, getSpeakingToken, listSpeakingSessions, listSpeakingTopics, saveSpeakingTurn } from '../controllers/speaking-chat-controller.js';
import { requireFeature } from '../middleware/require-feature.js';
import { validateBody } from '../middleware/validate-body.js';
import { speakingAssessmentSchema, speakingSessionSchema, speakingTurnSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();
const tokenLimit = rateLimit({ windowMs: 60_000, limit: 6, keyGenerator: (request) => request.user._id.toString(), standardHeaders: 'draft-7', legacyHeaders: false });
const turnLimit = rateLimit({ windowMs: 60_000, limit: 40, keyGenerator: (request) => request.user._id.toString(), standardHeaders: 'draft-7', legacyHeaders: false });
const assessmentLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: (request) => request.user._id.toString(), standardHeaders: 'draft-7', legacyHeaders: false });

router.use(requireFeature('speakingTutor'));
router.get('/topics', listSpeakingTopics);
router.route('/sessions').get(asyncHandler(listSpeakingSessions)).post(validateBody(speakingSessionSchema), asyncHandler(createSpeakingSession));
router.get('/sessions/:id', asyncHandler(getSpeakingSession));
router.post('/sessions/:id/token', tokenLimit, asyncHandler(getSpeakingToken));
router.post('/sessions/:id/assess', assessmentLimit, validateBody(speakingAssessmentSchema), asyncHandler(assessSpeakingTurn));
router.post('/sessions/:id/turns', turnLimit, validateBody(speakingTurnSchema), asyncHandler(saveSpeakingTurn));

export default router;
