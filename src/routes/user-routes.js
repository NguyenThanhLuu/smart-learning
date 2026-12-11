import { Router } from 'express';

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
