// https://aistudio.google.com/docs/live-api/live-translate#supported-languages
const languages = {
  af: 'Afrikaans', sq: 'Albanian', am: 'Amharic', ar: 'Arabic', hy: 'Armenian', az: 'Azerbaijani',
  eu: 'Basque', be: 'Belarusian', bn: 'Bengali', bs: 'Bosnian', bg: 'Bulgarian', my: 'Burmese',
  'zh-Hans': 'Chinese (Simplified)', hr: 'Croatian', cs: 'Czech', da: 'Danish', nl: 'Dutch',
  en: 'English', et: 'Estonian', fil: 'Filipino', fi: 'Finnish', fr: 'French', gl: 'Galician',
  ka: 'Georgian', de: 'German', el: 'Greek', gu: 'Gujarati', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian',
  is: 'Icelandic', id: 'Indonesian', it: 'Italian', ja: 'Japanese', jv: 'Javanese', kn: 'Kannada',
  kk: 'Kazakh', km: 'Khmer', rw: 'Kinyarwanda', ko: 'Korean', lo: 'Lao', lv: 'Latvian', lt: 'Lithuanian',
  mk: 'Macedonian', ms: 'Malay', ml: 'Malayalam', mr: 'Marathi', mn: 'Mongolian', ne: 'Nepali',
  no: 'Norwegian', fa: 'Persian', pl: 'Polish', 'pt-BR': 'Portuguese (Brazil)', 'pt-PT': 'Portuguese (Portugal)',
  pa: 'Punjabi', ro: 'Romanian', ru: 'Russian', sr: 'Serbian', si: 'Sinhala', sk: 'Slovak', sl: 'Slovenian',
  es: 'Spanish', su: 'Sundanese', sw: 'Swahili', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai',
  tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese', zu: 'Zulu',
};

export const INTERPRETER_LANGUAGES = Object.entries(languages).map(([code, label]) => ({ code, label }));

export function isInterpreterPair([first, second]) {
  return Object.hasOwn(languages, first) && Object.hasOwn(languages, second)
    && first.split('-')[0] !== second.split('-')[0];
}
