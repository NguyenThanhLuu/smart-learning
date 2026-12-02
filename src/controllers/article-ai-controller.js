import { Article } from '../models/Article.js';
import { ApiError } from '../utils/api-error.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';

async function getContext(request) {
  const article = await Article.findOne({
    _id: request.params.id,
    user: request.user._id,
  });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');

  const content = article.content.replace(/\s+/gu, ' ');
  const segment = request.body.segment.replace(/\s+/gu, ' ');
  const text = request.body.text.replace(/\s+/gu, ' ');
  const segmentIndex = content.indexOf(segment);
  if (segmentIndex < 0 || !segment.includes(text)) {
    throw new ApiError(400, 'The selected text must belong to this article.');
  }

  return {
    text,
    context: content.slice(Math.max(0, segmentIndex - 250), segmentIndex + segment.length + 250),
    precedingContext: content.slice(Math.max(0, segmentIndex - 160), segmentIndex),
  };
}

async function requestGemini(prompt, stream, signal) {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new ApiError(503, 'AI translation is not configured.');
  }
  let upstream;
  try {
    upstream = await fetch(`${GEMINI_URL}${encodeURIComponent(MODEL)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: stream ? { temperature: 0.2 } : {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              pronunciation: { type: 'STRING' },
              meaning: { type: 'STRING' },
            },
            required: ['pronunciation', 'meaning'],
          },
        },
      }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
    });
  } catch {
    throw new ApiError(502, 'AI translation is temporarily unavailable.');
  }

  if (!upstream.ok) {
    throw new ApiError(upstream.status === 429 ? 429 : 502, 'AI translation is temporarily unavailable.');
  }
  return upstream;
}

export async function explainSelection(request, response) {
  const { text, context } = await getContext(request);
  const prompt = `You help a Vietnamese learner understand English in context. Selected English: ${JSON.stringify(text)}. Article context: ${JSON.stringify(context)}. Return a JSON object with pronunciation and meaning. meaning is natural Vietnamese, accurate to this context. pronunciation is a broad General American English IPA transcription of the selected word or entire phrase. Use IPA symbols, primary stress where appropriate, and pronounce grammatical endings such as final /s/ and /z/. For example, lots is /lɑts/ and hello my name is /həˈloʊ maɪ neɪm/. Return the IPA transcription without surrounding slashes, phonetic respelling, labels, or explanations.`;
  const upstream = await requestGemini(prompt, false, request.signal);
  let result;
  try {
    const payload = await upstream.json();
    result = JSON.parse(payload.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text || '').join('') || '');
  } catch {
    throw new ApiError(502, 'AI returned an invalid translation.');
  }
  if (typeof result.pronunciation !== 'string' || typeof result.meaning !== 'string' || !result.pronunciation.trim() || !result.meaning.trim()) {
    throw new ApiError(502, 'AI returned an incomplete translation.');
  }
  response.json({ data: {
    text,
    pronounce: result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ').trim(),
    meaning: result.meaning.trim(),
  } });
}

export async function translateSegment(request, response) {
  const { text, precedingContext } = await getContext(request);
  const prompt = `Translate ONLY the English caption below into Vietnamese. Previous context is for understanding word meanings only. Never translate, summarize, or add details from the context. Keep the translation close to the caption's length. Preserve repeated words, hesitations, and incomplete phrases. If the caption ends mid-sentence, leave the Vietnamese unfinished rather than inventing the rest. Return only the translation, with no explanation or markdown. Previous context: ${JSON.stringify(precedingContext)}. Caption to translate: ${JSON.stringify(text)}.`;
  const controller = new AbortController();
  response.on('close', () => controller.abort());
  const upstream = await requestGemini(prompt, true, controller.signal);
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.flushHeaders();

  try {
    const decoder = new TextDecoder();
    let buffer = '';
    let output = '';
    const maxTranslationLength = Math.max(80, text.length * 3);
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/u);
      buffer = events.pop();
      for (const event of events) {
        const data = event.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
        if (!data) continue;
        const payload = JSON.parse(data);
        const delta = payload.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text || '').join('') || '';
        if (delta) {
          output += delta;
          if (output.length > maxTranslationLength) {
            response.write(`data: ${JSON.stringify({ error: 'AI translation was longer than the selected section. Please try again.' })}\n\n`);
            return;
          }
          response.write(`data: ${JSON.stringify({ text: delta })}\n\n`);
        }
      }
    }
    response.write(`data: ${JSON.stringify(output.trim() ? { done: true } : { error: 'AI returned an empty translation.' })}\n\n`);
  } catch {
    if (!response.destroyed) {
      response.write(`data: ${JSON.stringify({ error: 'AI translation was interrupted.' })}\n\n`);
    }
  } finally {
    if (!response.destroyed) response.end();
  }
}
