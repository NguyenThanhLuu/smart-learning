import assert from 'node:assert/strict';
import test from 'node:test';

import { getNativeLanguage } from '../src/utils/native-language.js';

test('uses Vietnamese by default and accepts a supported native language', () => {
  assert.deepEqual(getNativeLanguage({}), { code: 'vi', name: 'Vietnamese', speechTag: 'vi-VN' });
  assert.deepEqual(getNativeLanguage({ headers: { 'x-native-language': 'es' } }), { code: 'es', name: 'Spanish', speechTag: 'es-ES' });
  assert.deepEqual(getNativeLanguage({ headers: { 'x-native-language': 'unsupported' } }), { code: 'vi', name: 'Vietnamese', speechTag: 'vi-VN' });
});
