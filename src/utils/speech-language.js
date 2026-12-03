const VIETNAMESE_MARKS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/giu;

export function detectSpeechLanguage(text) {
  const marks = text.match(VIETNAMESE_MARKS) || [];
  const shortPhrase = text.trim().split(/\s+/u).length <= 8;
  return marks.length >= 2 || (shortPhrase && marks.length >= 1) || /[ăđơư]/iu.test(text) ? 'vi-VN' : 'en-US';
}
