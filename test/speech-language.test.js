import assert from 'node:assert/strict';
import test from 'node:test';

import { detectSpeechLanguage } from '../src/utils/speech-language.js';
import { serializeArticle } from '../src/utils/serializers.js';

test('detects Vietnamese article text independently of a short timeline item', () => {
  assert.equal(detectSpeechLanguage('0:00\tXin chào các bạn.\n0:04\tHôm nay chúng ta học tiếng Việt.'), 'vi-VN');
  assert.equal(detectSpeechLanguage('0:00\tHello everyone.\n0:04\tWe are learning English.'), 'en-US');
  assert.equal(detectSpeechLanguage('0:00\tThe story began in Hồ Chí Minh City.\n0:01\tWe learned about Việt Nam and its history.'), 'en-US');
  assert.equal(detectSpeechLanguage('0:00\tこんにちは。日本語の記事を読みます。'), 'ja-JP');
  assert.equal(serializeArticle({ _id: 'article-1', user: 'user-1', title: 'A lesson',
    content: '0:00\tThe story began in Hồ Chí Minh City.' }).speechLanguage, 'en-US');
});
