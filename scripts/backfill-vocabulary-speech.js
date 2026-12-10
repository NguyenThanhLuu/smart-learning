import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { backfillVocabularySpeech } from '../src/utils/vocabulary-speech.js';

const batchSize = Number(process.env.VOCABULARY_SPEECH_BATCH_SIZE || 100);
if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
  throw new Error('VOCABULARY_SPEECH_BATCH_SIZE must be an integer from 1 to 100.');
}

try {
  await connectDatabase();
  let total = 0;
  while (true) {
    const { processed, quotaReached } = await backfillVocabularySpeech(batchSize, Number.POSITIVE_INFINITY);
    total += processed;
    console.log(`Processed ${total} vocabulary speech jobs so far.`);
    if (processed < batchSize || quotaReached) break;
  }
} finally {
  await disconnectDatabase();
}
