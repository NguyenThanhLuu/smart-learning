const TIMELINE_PREFIX = /^\s*\d{1,3}:(?:[0-5]\d:)?[0-5]\d[ \t]*(?:(?:\d+[ \t]+(?:hours?|minutes?|seconds?|giờ|phút|giây),?[ \t]*){1,3})?/gimu;
const VIETNAMESE_DISTINCTIVE = /[\u1ea0-\u1ef9ăđơư]/u;
const LANGUAGE_WORDS = {
  'en-US': new Set('a about an and are as at be but by can do english for from had has have he her his how i in is it its language means not of on or our phrase read say she that the their there they this to video vietnamese was we were what when which who will with word you your hello'.split(' ')),
  'vi-VN': new Set('anh bạn bài các chào cho chúng có của đã đang đến được để đó hôm không là làm một nay này người những nói ở sẽ sự ta tiếng tôi trong từ và về với xin'.split(' ')),
  'es-ES': new Set('ahora al como cómo con de del el ella en es esta está estoy hola la las lo los más no para por que se sí son su un una y yo'.split(' ')),
  'fr-FR': new Set('avec bonjour ce cette dans de des du elle en est et être ils je la le les mais mon nous pas pour que qui sont sur un une vous'.split(' ')),
  'de-DE': new Set('aber auf aus das dem den der des die du ein eine einer es für guten ich im in ist mit nicht sie und uns von was wie wir zu'.split(' ')),
  'pt-BR': new Set('agora as com como de do dos e ela em está eu não nós o olá os para por que se seu sua um uma você'.split(' ')),
  'id-ID': new Set('adalah aku apa bagi bahwa dan dari dengan dia di halo ini itu kami karena ke kita lebih mereka tidak untuk yang'.split(' ')),
};
const SCRIPT_LANGUAGES = [
  ['ko-KR', /[\uac00-\ud7af]/gu],
  ['th-TH', /[\u0e00-\u0e7f]/gu],
  ['ar-SA', /[\u0600-\u06ff]/gu],
  ['hi-IN', /[\u0900-\u097f]/gu],
];

export function detectSpeechLanguage(text) {
  let source = String(text || '');
  if (source.length > 30_000) {
    const middle = Math.floor(source.length / 2);
    source = `${source.slice(0, 10_000)} ${source.slice(middle - 5_000, middle + 5_000)} ${source.slice(-10_000)}`;
  }
  source = source.replace(TIMELINE_PREFIX, ' ');
  const latinCount = (source.match(/\p{Script=Latin}/gu) || []).length;
  const kanaCount = (source.match(/[\u3040-\u30ff]/gu) || []).length;
  const hanCount = (source.match(/[\u3400-\u9fff]/gu) || []).length;
  if (kanaCount >= 2 && kanaCount >= hanCount * 0.08 && kanaCount + hanCount >= latinCount * 0.6) return 'ja-JP';
  for (const [language, pattern] of SCRIPT_LANGUAGES) {
    const count = (source.match(pattern) || []).length;
    if (count >= 2 && count >= latinCount * 0.6) return language;
  }
  if (hanCount >= 2 && hanCount >= latinCount * 0.6) return 'zh-CN';

  const words = source.toLowerCase().match(/\p{L}+/gu) || [];
  const scores = Object.entries(LANGUAGE_WORDS).map(([language, vocabulary]) => {
    const commonWords = words.reduce((count, word) => count + Number(vocabulary.has(word)), 0);
    const distinctiveWords = language === 'vi-VN'
      ? words.filter((word) => VIETNAMESE_DISTINCTIVE.test(word)).length
      : 0;
    return { language, score: commonWords * 2 + distinctiveWords };
  }).sort((left, right) => right.score - left.score);
  const [best, second] = scores;
  if (best.score >= 3 && best.score >= second.score * 1.5) return best.language;
  if (words.length <= 3 && words.some((word) => VIETNAMESE_DISTINCTIVE.test(word)) &&
      scores.find(({ language }) => language === 'en-US').score === 0) return 'vi-VN';
  return 'en-US';
}
