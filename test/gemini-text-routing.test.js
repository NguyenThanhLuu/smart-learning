import assert from 'node:assert/strict';
import test from 'node:test';

import { chooseGeminiTextOrder } from '../src/utils/gemini-text-routing.js';

const models = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];

test('routes two out of three text requests to the primary model', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((sequence) => chooseGeminiTextOrder(models, sequence)[0]), [
    models[0], models[0], models[1], models[0], models[0], models[1],
  ]);
});

test('routes a request away from a temporarily blocked text model', () => {
  const blockedUntil = { [models[0]]: new Date(Date.now() + 60_000) };
  assert.deepEqual(chooseGeminiTextOrder(models, 1, blockedUntil), [models[1], models[0]]);
});
