import assert from 'node:assert/strict';
import test from 'node:test';

import { formatVocabularyMeaning, getVocabularyMeaningSchema, isSingleVocabularyWord } from '../src/utils/vocabulary-meaning.js';

test('formats distinct parts of speech inside the meaning of one word', () => {
  assert.equal(isSingleVocabularyWord(' run '), true);
  assert.deepEqual(getVocabularyMeaningSchema('run').required, ['pronunciation', 'senses']);
  assert.equal(formatVocabularyMeaning('run', { senses: [
    { partOfSpeech: 'verb', meaning: 'chạy' },
    { partOfSpeech: 'noun', meaning: 'cuộc chạy' },
    { partOfSpeech: '(v)', meaning: '(v) chạy' },
  ] }), '(v) chạy, (n) cuộc chạy');
});

test('keeps a multiword phrase meaning without part-of-speech labels', () => {
  assert.equal(isSingleVocabularyWord('run into'), false);
  assert.deepEqual(getVocabularyMeaningSchema('run into').required, ['pronunciation', 'meaning']);
  assert.equal(formatVocabularyMeaning('run into', { meaning: '(v) tình cờ gặp', senses: [
    { partOfSpeech: 'v', meaning: 'gặp' },
  ] }), 'tình cờ gặp');
});

test('rejects missing or unusable senses for a single word', () => {
  assert.equal(formatVocabularyMeaning('hello', { meaning: 'xin chào' }), '');
  assert.equal(formatVocabularyMeaning('hello', { senses: [{ partOfSpeech: 'unknown', meaning: 'xin chào' }] }), '');
});
