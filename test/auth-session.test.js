import assert from 'node:assert/strict';
import test from 'node:test';

process.env.JWT_SECRET ||= 'test-jwt-secret-with-at-least-32-characters';
process.env.REFRESH_TOKEN_SECRET ||= 'test-refresh-secret-with-at-least-32-characters';
process.env.CODE_PEPPER ||= 'test-code-pepper-with-at-least-32-characters';

const { loginWithCode, refreshSession } = await import('../src/controllers/auth-controller.js');
const { env } = await import('../src/config/env.js');
const { User } = await import('../src/models/User.js');
const { createRefreshToken, verifyAccessToken, verifyRefreshToken } = await import('../src/utils/token.js');

function responseRecorder() {
  return {
    cookies: [],
    cleared: [],
    cookie(...args) { this.cookies.push(args); },
    clearCookie(...args) { this.cleared.push(args); },
    json(payload) { this.payload = payload; },
  };
}

test('new sign-in replaces the previous device session atomically', async (context) => {
  const user = {
    _id: 'user-id', id: 'user-id', name: 'Learner', role: 'user',
    isActive: true, tokenVersion: 2,
  };
  context.mock.method(User, 'findOne', async () => user);
  context.mock.method(User, 'findOneAndUpdate', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: 'user-id', isActive: { $ne: false } });
    assert.deepEqual(update.$inc, { tokenVersion: 1 });
    assert.ok(update.$set.lastSeenAt instanceof Date);
    assert.equal(options.returnDocument, 'after');
    return { ...user, tokenVersion: 3 };
  });
  const response = responseRecorder();
  await loginWithCode({ body: { code: '123456' } }, response);
  assert.equal(verifyAccessToken(response.payload.data.accessToken).version, 3);
  assert.equal(verifyRefreshToken(response.cookies[0][1]).version, 3);
});

test('old device refresh is rejected after a new sign-in', async (context) => {
  const oldUser = { id: 'user-id', tokenVersion: 2 };
  const cookie = createRefreshToken(oldUser);
  context.mock.method(User, 'findById', async () => ({ ...oldUser, tokenVersion: 3, isActive: true }));
  const response = responseRecorder();
  await assert.rejects(
    refreshSession({ get: () => `${env.refreshTokenCookieName}=${cookie}` }, response),
    { statusCode: 401, errorCode: 'SESSION_REPLACED' }
  );
  assert.equal(response.cleared.length, 1);
});

test('temporary database failure does not clear a valid refresh cookie', async (context) => {
  const cookie = createRefreshToken({ id: 'user-id', tokenVersion: 2 });
  const outage = new Error('Database unavailable');
  context.mock.method(User, 'findById', async () => { throw outage; });
  const response = responseRecorder();
  await assert.rejects(refreshSession({ get: () => `${env.refreshTokenCookieName}=${cookie}` }, response), outage);
  assert.equal(response.cleared.length, 0);
});
