import assert from 'node:assert/strict';
import test from 'node:test';
import { updateVocabulary } from '../src/controllers/vocabulary-controller.js';
import { Vocabulary } from '../src/models/Vocabulary.js';

import {
  createVocabularySchema,
  updateVocabularySchema,
} from '../src/schemas/request-schemas.js';

test('validates vocabulary creation fields', () => {
  const result = createVocabularySchema.safeParse({
    name: ' example ',
    pronounce: ' ig-zam-puhl ',
    meaning: ' example meaning ',
    timesReviewed: 0,
    reviewDate: '2026-11-26 00:00:00',
  });

  assert.equal(result.success, true);
  assert.equal(result.data.name, 'example');
  assert.equal(result.data.pronounce, 'ig-zam-puhl');
});

test('accepts vocabulary text edits and review progress updates', () => {
  assert.equal(
    updateVocabularySchema.safeParse({
      name: 'updated',
      pronounce: 'updated pronunciation',
      meaning: 'updated meaning',
    }).success,
    true
  );
  assert.equal(
    updateVocabularySchema.safeParse({
      reviewDate: '2026-11-27 00:00:00',
      timesReviewed: 3,
    }).success,
    true
  );
});

test('rejects incomplete vocabulary text edits', () => {
  const result = updateVocabularySchema.safeParse({
    name: 'updated',
    pronounce: '',
    meaning: 'updated meaning',
  });

  assert.equal(result.success, false);
});

test('records when a vocabulary card is reviewed for the daily game', async (context) => {
  context.mock.method(Vocabulary, 'findOneAndUpdate', async (_filter, updates) => {
    assert.ok(updates.lastReviewedAt instanceof Date);
    return { _id: 'word-id', user: 'learner-id', name: 'hello', meaning: 'xin chào',
      pronounce: 'həˈloʊ', ...updates };
  });
  const response = { json(payload) { this.payload = payload; } };
  await updateVocabulary({ user: { _id: 'learner-id' }, params: { id: 'word-id' },
    body: { reviewDate: '2026-12-07 00:00:00', timesReviewed: 1 } }, response);
  assert.equal(typeof response.payload.data.lastReviewedAt, 'string');
});
