import assert from 'node:assert/strict';
import test from 'node:test';

import { detectSpeechLanguage } from '../src/utils/speech-language.js';

test('detects Vietnamese article text independently of a short timeline item', () => {
  assert.equal(detectSpeechLanguage('0:00\tXin chào các bạn.\n0:04\tHôm nay chúng ta học tiếng Việt.'), 'vi-VN');
  assert.equal(detectSpeechLanguage('0:00\tHello everyone.\n0:04\tWe are learning English.'), 'en-US');
});
