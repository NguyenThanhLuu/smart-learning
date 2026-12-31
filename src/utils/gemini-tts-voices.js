import { ApiError } from './api-error.js';

export const GEMINI_TTS_VOICES = Object.freeze(['Kore', 'Sulafat', 'Gacrux', 'Erinome', 'Charon', 'Orus']);
export const DEFAULT_GEMINI_TTS_VOICE = 'Gacrux';

export function resolveGeminiTtsVoice(voice = DEFAULT_GEMINI_TTS_VOICE) {
  if (!GEMINI_TTS_VOICES.includes(voice)) throw new ApiError(400, 'Choose a supported full article voice.');
  return voice;
}

export function geminiSpeechStyle(language) {
  // Voice identity comes from speech_config. Extra identity instructions cause drift.
  return `Natural, clear narration in ${language}.`;
}
