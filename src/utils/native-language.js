const LANGUAGES = Object.freeze({
  vi: 'Vietnamese', es: 'Spanish', fr: 'French', de: 'German',
  pt: 'Portuguese', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
  th: 'Thai', id: 'Indonesian', ar: 'Arabic', hi: 'Hindi',
});

export function getNativeLanguage(request) {
  const code = request.get?.('X-Native-Language') || request.headers?.['x-native-language'] || 'vi';
  return { code: Object.hasOwn(LANGUAGES, code) ? code : 'vi', name: LANGUAGES[code] || 'Vietnamese' };
}
