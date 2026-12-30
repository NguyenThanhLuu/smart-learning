import { ApiError } from './api-error.js';

export const GEMINI_TTS_VOICES = Object.freeze(['Kore', 'Sulafat', 'Gacrux', 'Erinome', 'Charon', 'Orus']);
export const DEFAULT_GEMINI_TTS_VOICE = 'Gacrux';

export function resolveGeminiTtsVoice(voice = DEFAULT_GEMINI_TTS_VOICE) {
  if (!GEMINI_TTS_VOICES.includes(voice)) throw new ApiError(400, 'Choose a supported full article voice.');
  return voice;
}

export function geminiSpeechStyle(language) {
  return `Read naturally in ${language} with clear pronunciation and steady pacing. `
    + 'Use only the configured voice and keep one consistent speaker throughout the entire text. '
    + 'Do not switch voices, imitate characters, or add commentary. Read the text verbatim.';
}
