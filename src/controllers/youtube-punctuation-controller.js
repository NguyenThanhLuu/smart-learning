import { ApiError } from '../utils/api-error.js';
import { requestGeminiContent } from '../utils/gemini-request.js';

export async function punctuateYouTubeTranscript(request, response) {
  const prompt = `Restore natural English punctuation and sentence capitalization in the TARGET transcript. Read the full passage for meaning, grammar, questions, quotations, and clause boundaries. Add commas and sentence endings only where they belong in context. A chunk may begin or end in the middle of a sentence, so keep sentence continuity across chunk boundaries. Preserve the original words and their order. Do not summarize, translate, explain, add headings, or include timestamps. Return only the punctuated TARGET passage as plain text. PREVIOUS transcript context (read only): ${JSON.stringify(request.body.previousContext || '')}. TARGET transcript: ${JSON.stringify(request.body.content)}. FOLLOWING transcript context (read only): ${JSON.stringify(request.body.nextContext || '')}.`;
  const { result: content } = await requestGeminiContent({
    body: {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 },
    },
    signal: request.signal,
    timeoutMs: 45_000,
    operation: 'youtube_punctuation',
    notConfiguredMessage: 'AI punctuation is not configured.',
    unavailableMessage: 'AI punctuation is temporarily unavailable.',
    invalidResponseMessage: 'AI could not punctuate these subtitles. Please try again.',
    parseResponse: async (upstream) => {
      const payload = await upstream.json();
      const finishReason = payload.candidates?.[0]?.finishReason;
      if (finishReason && finishReason !== 'STOP') {
        throw new ApiError(502, 'AI returned incomplete punctuation. Please try again.');
      }
      const text = payload.candidates[0].content?.parts
        ?.filter((part) => !part.thought)
        .map((part) => part.text || '')
        .join('')
        .replace(/\s+/gu, ' ')
        .trim();
      const sourceLength = request.body.content.length;
      if (!text || text.length < sourceLength * 0.6 || text.length > sourceLength * 1.5 ||
          /^\d{1,3}:[0-5]\d(?::[0-5]\d)?\s/u.test(text) ||
          (sourceLength > 50 && !/[.,!?;:]/u.test(text))) {
        throw new ApiError(502, 'AI returned invalid subtitle punctuation. Please try again.');
      }
      return text;
    },
  });
  response.json({ data: { content } });
}
