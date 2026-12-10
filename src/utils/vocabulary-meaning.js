const PART_OF_SPEECH = new Map([
  ['n', 'n'], ['noun', 'n'],
  ['v', 'v'], ['verb', 'v'],
  ['adj', 'adj'], ['adjective', 'adj'],
  ['adv', 'adv'], ['adverb', 'adv'],
  ['pron', 'pron'], ['pronoun', 'pron'],
  ['prep', 'prep'], ['preposition', 'prep'],
  ['conj', 'conj'], ['conjunction', 'conj'],
  ['interj', 'interj'], ['interjection', 'interj'],
  ['det', 'det'], ['determiner', 'det'], ['article', 'det'],
  ['aux', 'aux'], ['auxiliary', 'aux'],
  ['modal', 'modal'], ['num', 'num'], ['numeral', 'num'],
]);

export function isSingleVocabularyWord(text) {
  const value = String(text || '').trim();
  return Boolean(value) && !/\s/u.test(value);
}

export function getVocabularyMeaningSchema(text) {
  const properties = { pronunciation: { type: 'STRING' } };
  if (isSingleVocabularyWord(text)) {
    properties.senses = {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          partOfSpeech: { type: 'STRING' },
          meaning: { type: 'STRING' },
        },
        required: ['partOfSpeech', 'meaning'],
      },
    };
  } else {
    properties.meaning = { type: 'STRING' };
  }
  return { type: 'OBJECT', properties, required: Object.keys(properties) };
}

export function getVocabularyMeaningInstruction(text, languageName, context = false) {
  if (!isSingleVocabularyWord(text)) {
    return `Return meaning as one concise, natural ${languageName} translation of the entire phrase, without part-of-speech labels or explanations.`;
  }
  return `Return senses as an array of the common meanings of this single English word${context ? ' that fit the provided context' : ''}. Each sense must have partOfSpeech (use only n, v, adj, adv, pron, prep, conj, interj, det, aux, modal, or num) and a concise ${languageName} meaning without a part-of-speech label. Include distinct common parts of speech only when they genuinely apply; do not invent senses. Do not return a meaning field.`;
}

export function formatVocabularyMeaning(text, result) {
  if (!isSingleVocabularyWord(text)) {
    return typeof result?.meaning === 'string'
      ? result.meaning.replace(/\((?:n|v|adj|adv|pron|prep|conj|interj|det|aux|modal|num)\)\s*/giu, '').trim()
      : '';
  }
  if (!Array.isArray(result?.senses)) return '';
  const seen = new Set();
  const senses = [];
  for (const item of result.senses) {
    const label = typeof item?.partOfSpeech === 'string'
      ? PART_OF_SPEECH.get(item.partOfSpeech.trim().toLowerCase().replace(/^[().\s]+|[().\s]+$/gu, ''))
      : null;
    const meaning = typeof item?.meaning === 'string' ? item.meaning.trim().replace(/^\([a-z]+\)\s*/iu, '') : '';
    if (!label || !meaning || seen.has(`${label}:${meaning.toLocaleLowerCase()}`)) continue;
    seen.add(`${label}:${meaning.toLocaleLowerCase()}`);
    senses.push(`(${label}) ${meaning}`);
    if (senses.length === 5) break;
  }
  return senses.join(', ');
}
