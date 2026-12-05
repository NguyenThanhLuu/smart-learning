import assert from 'node:assert/strict';
import test from 'node:test';

import { updateUserPermissions } from '../src/controllers/user-controller.js';
import { requireFeature } from '../src/middleware/require-feature.js';
import { User } from '../src/models/User.js';
import { serializeUser } from '../src/utils/serializers.js';

test('feature middleware allows admin and granted users, and rejects others', () => {
  const check = requireFeature('writingTutor');
  for (const user of [{ role: 'admin' }, { role: 'user', permissions: { writingTutor: true } }]) {
    let outcome;
    check({ user }, {}, (error) => { outcome = error || 'allowed'; });
    assert.equal(outcome, 'allowed');
  }
  let denied;
  check({ user: { role: 'user' } }, {}, (error) => { denied = error; });
  assert.equal(denied.statusCode, 403);
  const speakingCheck = requireFeature('speakingTutor');
  let speakingDenied;
  speakingCheck({ user: { role: 'user', permissions: { writingTutor: true } } }, {}, (error) => { speakingDenied = error; });
  assert.equal(speakingDenied.statusCode, 403);
  speakingCheck({ user: { role: 'user', permissions: { speakingTutor: true } } }, {}, (error) => { speakingDenied = error || 'allowed'; });
  assert.equal(speakingDenied, 'allowed');
});

test('admin updates only a regular account feature permissions', async (context) => {
  context.mock.method(User, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: 'account-id', role: 'user' });
    assert.deepEqual(update, { $set: {
      'permissions.writingTutor': true,
      'permissions.speakingTutor': true,
      'permissions.liveInterpreter': true,
      'permissions.fullArticleTranslation': false,
      'permissions.articleReadAloud': true,
    } });
    assert.equal(options.runValidators, true);
    return { _id: 'account-id', name: 'Learner', role: 'user', permissions: { writingTutor: true, speakingTutor: true, liveInterpreter: true, fullArticleTranslation: false, articleReadAloud: true } };
  });
  const response = { json(payload) { this.payload = payload; } };
  await updateUserPermissions({ params: { id: 'account-id' }, body: { writingTutor: true, speakingTutor: true, liveInterpreter: true, fullArticleTranslation: false, articleReadAloud: true } }, response);
  assert.deepEqual(response.payload.data.permissions, { writingTutor: true, speakingTutor: true, liveInterpreter: true, fullArticleTranslation: false, articleReadAloud: true });
  assert.deepEqual(serializeUser({ role: 'admin' }).permissions, { writingTutor: true, speakingTutor: true, liveInterpreter: true, fullArticleTranslation: true, articleReadAloud: true });
});
