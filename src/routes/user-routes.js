import { Router } from 'express';

import {
  completeBackgroundMusicUpload, deleteBackgroundMusic, getBackgroundMusic,
  getBackgroundMusicChunk, startBackgroundMusicUpload, uploadBackgroundMusicChunk,
} from '../controllers/background-music-controller.js';

import {
  activateUserAccount,
  createUser,
  deactivateUserAccount,
  getCurrentUser,
  updateLearningPreferences,
  listUserAccounts,
  updateCurrentUser,
  updateUserPermissions,
} from '../controllers/user-controller.js';
import { requireRole } from '../middleware/require-role.js';
import { validateBody } from '../middleware/validate-body.js';
import { learningPreferencesSchema, userAccountSchema, userPermissionsSchema } from '../schemas/request-schemas.js';
import { asyncHandler } from '../utils/async-handler.js';

const router = Router();

router.get('/', requireRole('admin'), asyncHandler(listUserAccounts));
router.get('/me', asyncHandler(getCurrentUser));
router.get('/me/background-music', asyncHandler(getBackgroundMusic));
router.post('/me/background-music/upload', asyncHandler(startBackgroundMusicUpload));
router.put('/me/background-music/upload/:trackId/:index', asyncHandler(uploadBackgroundMusicChunk));
router.post('/me/background-music/upload/:trackId/complete', asyncHandler(completeBackgroundMusicUpload));
router.get('/me/background-music/:trackId/chunks/:index', asyncHandler(getBackgroundMusicChunk));
router.delete('/me/background-music', asyncHandler(deleteBackgroundMusic));
router.patch('/me/learning-preferences', validateBody(learningPreferencesSchema), asyncHandler(updateLearningPreferences));
router.patch(
  '/me',
  validateBody(userAccountSchema),
  asyncHandler(updateCurrentUser)
);
router.post(
  '/',
  requireRole('admin'),
  validateBody(userAccountSchema),
  asyncHandler(createUser)
);
router.patch(
  '/:id/activate',
  requireRole('admin'),
  asyncHandler(activateUserAccount)
);
router.patch(
  '/:id/deactivate',
  requireRole('admin'),
  asyncHandler(deactivateUserAccount)
);
router.patch('/:id/permissions', requireRole('admin'), validateBody(userPermissionsSchema), asyncHandler(updateUserPermissions));

export default router;
