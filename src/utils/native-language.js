const LANGUAGES = Object.freeze({
  vi: 'Vietnamese', es: 'Spanish', fr: 'French', de: 'German',
  pt: 'Portuguese', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
  th: 'Thai', id: 'Indonesian', ar: 'Arabic', hi: 'Hindi',
});

const SPEECH_TAGS = Object.freeze({
  vi: 'vi-VN', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
  pt: 'pt-BR', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-CN',
  th: 'th-TH', id: 'id-ID', ar: 'ar-SA', hi: 'hi-IN',
});

export function getNativeLanguage(request) {
  const code = request.get?.('X-Native-Language') || request.headers?.['x-native-language'] || 'vi';
  const normalized = Object.hasOwn(LANGUAGES, code) ? code : 'vi';
  return { code: normalized, name: LANGUAGES[normalized], speechTag: SPEECH_TAGS[normalized] };
}
