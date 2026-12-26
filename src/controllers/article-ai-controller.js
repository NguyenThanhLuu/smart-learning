import { createHash } from 'node:crypto';

import { Article } from '../models/Article.js';
import { ArticleTranslationChunk } from '../models/ArticleTranslationChunk.js';
import { ApiError } from '../utils/api-error.js';
import { getTranslationChunks } from '../utils/article-translation.js';
import { requestGeminiContent } from '../utils/gemini-request.js';
import { getNativeLanguage } from '../utils/native-language.js';
import { detectSpeechLanguage } from '../utils/speech-language.js';
import { answerSelectionQuestion } from '../utils/answer-selection-question.js';
import { formatVocabularyMeaning, getVocabularyMeaningInstruction, getVocabularyMeaningSchema } from '../utils/vocabulary-meaning.js';

function logGeminiUsage(operation, usage, model) {
  if (!usage || !Number.isFinite(usage.totalTokenCount)) return;
  console.info('Gemini token usage', {
    operation,
    model,
    inputTokens: usage.promptTokenCount || 0,
    outputTokens: usage.candidatesTokenCount || 0,
    thinkingTokens: usage.thoughtsTokenCount || 0,
    totalTokens: usage.totalTokenCount,
  });
}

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

export async function askArticleSelection(request, response) {
  const { text, context } = await getContext(request);
  const selectionIndex = context.indexOf(text);
  const contextWindow = context.slice(Math.max(0, selectionIndex - 350), selectionIndex + text.length + 350);
  const reply = await answerSelectionQuestion(request, { text, context: contextWindow });
  response.json({ data: { reply } });
}

async function requestGemini(prompt, stream, signal, operation, plainText = false, parseResponse, invalidResponseMessage, responseSchema) {
  return requestGeminiContent({
    body: {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: stream || plainText ? { temperature: 0.2 } : {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: responseSchema || {
          type: 'OBJECT',
          properties: {
            pronunciation: { type: 'STRING' },
            meaning: { type: 'STRING' },
          },
          required: ['pronunciation', 'meaning'],
        },
      },
    },
    stream,
    signal,
    timeoutMs: 45_000,
    operation,
    notConfiguredMessage: 'AI translation is not configured.',
    unavailableMessage: 'AI translation is temporarily unavailable.',
    parseResponse,
    invalidResponseMessage,
  });
}

export async function getFullTranslationContext(request) {
  const article = await Article.findOne({
    _id: request.params.id,
    user: request.user._id,
  });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const chunks = getTranslationChunks(article.content);
  if (!chunks.length) throw new ApiError(422, 'This article has no text to translate.');
  if (chunks.length > 2001) throw new ApiError(422, 'This article is too long to translate.');
  const language = getNativeLanguage(request);
  const sourceHash = createHash('sha256')
    .update(JSON.stringify([article.content, language.code]))
    .digest('hex');
  const legacySourceHash = createHash('sha256')
    .update(JSON.stringify(language.code === 'vi'
      ? [article.title || '', article.content]
      : [article.title || '', article.content, language.code]))
    .digest('hex');
  return { article, chunks, sourceHash, legacySourceHash, language };
}

async function getSavedTranslationParts(request, context) {
  const filter = { article: request.params.id, user: request.user._id };
  const saved = await ArticleTranslationChunk.find({ ...filter, sourceHash: context.sourceHash });
  const byCursor = new Map(saved.filter((part) => part.text?.trim()).map((part) => [part.cursor, part]));
  const complete = () => context.chunks.every((_, index) => byCursor.get(index)?.text?.trim());
  if (complete()) return byCursor;

  const currentTitleParts = await ArticleTranslationChunk.find({ ...filter, sourceHash: context.legacySourceHash });
  for (const part of currentTitleParts) {
    if (part.text?.trim() && !byCursor.has(part.cursor)) byCursor.set(part.cursor, part);
  }
  if (complete()) return byCursor;

  const allParts = await ArticleTranslationChunk.find(filter);
  const groups = new Map();
  for (const part of allParts) {
    if (!part.sourceHash || part.languageCode ||
        [context.sourceHash, context.legacySourceHash].includes(part.sourceHash)) continue;
    if (!groups.has(part.sourceHash)) groups.set(part.sourceHash, []);
    groups.get(part.sourceHash).push(part);
  }
  const matchingGroups = [...groups.values()]
    .filter((parts) => detectSpeechLanguage(parts.map((part) => part.text).join(' ')) === context.language.speechTag)
    .sort((left, right) => right.length - left.length);
  for (const part of matchingGroups[0] || []) {
    if (!byCursor.has(part.cursor)) byCursor.set(part.cursor, part);
  }
  return byCursor;
}

export async function getCompleteTranslatedArticle(request) {
  const context = await getFullTranslationContext(request);
  const byCursor = await getSavedTranslationParts(request, context);
  const translatedParts = context.chunks.map((_, index) => byCursor.get(index)?.text?.trim());
  if (translatedParts.some((part) => !part)) {
    throw new ApiError(409, 'Finish translating the article before listening.');
  }
  return { ...context, text: translatedParts.join(' ') };
}

export async function getSavedArticleTranslation(request, response) {
  if (request.user?.role !== 'admin' && request.user?.permissions?.fullArticleTranslation !== true) {
    throw new ApiError(403, 'You do not have permission for this action.');
  }
  const context = await getFullTranslationContext(request);
  const { article, chunks } = context;
  const byCursor = await getSavedTranslationParts(request, context);
  const translatedParts = [];
  while (translatedParts.length < chunks.length && byCursor.get(translatedParts.length)?.text?.trim()) {
    translatedParts.push(byCursor.get(translatedParts.length).text.trim());
  }
  const translationText = translatedParts.join(' ');
  const progress = translatedParts.length === chunks.length && translationText
    ? article.translatedNarrationProgress : null;
  const translationHash = createHash('sha256').update(translationText).digest('hex');
  const readingHash = createHash('sha256').update(JSON.stringify([translationText, context.language.code])).digest('hex');
  response.json({ data: {
    text: translationText,
    nextCursor: translatedParts.length === chunks.length ? null : translatedParts.length,
    totalChunks: chunks.length,
    readingProgress: translatedParts.length === chunks.length &&
      article.translatedReadingProgress?.sourceHash === readingHash
      ? { segmentIndex: article.translatedReadingProgress.segmentIndex } : null,
    ...(translatedParts.length === chunks.length ? { narrationProgress: progress?.sourceHash === translationHash
      ? { queueIndex: progress.queueIndex, text: progress.text, offsetSeconds: progress.offsetSeconds,
        ...(progress.segmentIndex != null ? { segmentIndex: progress.segmentIndex } : {}),
        ...(progress.audioStartSegmentIndex != null ? { audioStartSegmentIndex: progress.audioStartSegmentIndex } : {}),
        ...(progress.audioId ? { audioId: progress.audioId } : {}),
        ...(progress.provider ? { provider: progress.provider } : {}),
        ...(progress.edgeText ? { edgeText: progress.edgeText } : {}) }
      : null } : {}),
  } });
}

export async function translateArticleChunk(request, response) {
  if (request.user?.role !== 'admin' && request.user?.permissions?.fullArticleTranslation !== true) {
    throw new ApiError(403, 'You do not have permission for this action.');
  }
  const { article, chunks, sourceHash, legacySourceHash, language } = await getFullTranslationContext(request);
  const cursor = request.body.cursor;
  if (cursor >= chunks.length) throw new ApiError(400, 'The translation position is invalid.');

  const cacheFilter = {
    article: request.params.id,
    user: request.user._id,
    sourceHash,
    cursor,
  };
  const cached = await ArticleTranslationChunk.findOne(cacheFilter);
  const legacyCached = cached?.text?.trim() ? null : await ArticleTranslationChunk.findOne({
    article: request.params.id, user: request.user._id, sourceHash: legacySourceHash, cursor,
  });
  const reusable = cached?.text?.trim() ? cached : legacyCached;
  if (reusable?.text?.trim()) {
    response.json({ data: {
      text: reusable.text.trim(),
      nextCursor: cursor + 1 < chunks.length ? cursor + 1 : null,
      totalChunks: chunks.length,
    } });
    return;
  }

  const prompt = `Translate the TARGET PART of this English article into natural, accurate ${language.name} prose. Translate every idea without summarizing, inventing details, or adding explanations. Use the title and surrounding English context only to resolve meaning; do not translate the context. Keep sentences coherent with the rest of the article. Return only the ${language.name} translation of TARGET PART, with no timestamps, speaker markers, headings, or markdown. Article title: ${JSON.stringify(article.title || '')}. Previous English context: ${JSON.stringify(chunks[cursor - 1]?.slice(-250) || '')}. TARGET PART: ${JSON.stringify(chunks[cursor])}. Following English context: ${JSON.stringify(chunks[cursor + 1]?.slice(0, 250) || '')}.`;
  const { result: initialText } = await requestGemini(prompt, false, request.signal, 'full_article', true,
    async (upstream, model) => {
      const payload = await upstream.json();
      logGeminiUsage('full_article', payload.usageMetadata, model);
      const finishReason = payload.candidates?.[0]?.finishReason;
      if (finishReason && finishReason !== 'STOP') {
        throw new ApiError(502, 'AI returned an incomplete article translation. Please try again.');
      }
      const text = payload.candidates?.[0]?.content?.parts
        ?.filter((part) => !part.thought)
        .map((part) => part.text || '')
        .join('')
        .replace(/^[ \t]*\d{1,3}:\d{2}(?::\d{2})?(?:[ \t]+|$)/gmu, '')
        .trim();
      if (!text) throw new ApiError(502, 'AI returned an empty article translation.');
      return text;
    }, 'AI returned an invalid article translation.');
  let translatedText = initialText;
  try {
    await ArticleTranslationChunk.create({ ...cacheFilter, languageCode: language.code, text: translatedText });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await ArticleTranslationChunk.findOne(cacheFilter);
    if (!existing?.text?.trim()) throw error;
    translatedText = existing.text.trim();
  }
  response.json({ data: {
    text: translatedText,
    nextCursor: cursor + 1 < chunks.length ? cursor + 1 : null,
    totalChunks: chunks.length,
  } });
}

export async function explainSelection(request, response) {
  const { text, context } = await getContext(request);
  const language = getNativeLanguage(request);
  const prompt = `You help a ${language.name} learner understand English in context. Selected English: ${JSON.stringify(text)}. Article context: ${JSON.stringify(context)}. Return a JSON object. ${getVocabularyMeaningInstruction(text, language.name, true)} Use the article context to choose accurate meanings of the selected text only. pronunciation is a broad General American English IPA transcription of the selected word or entire phrase. Use IPA symbols, primary stress where appropriate, and pronounce grammatical endings such as final /s/ and /z/. For example, lots is /lɑts/ and hello my name is /həˈloʊ maɪ neɪm/. Return the IPA transcription without surrounding slashes, phonetic respelling, labels, or explanations.`;
  const { result } = await requestGemini(prompt, false, request.signal, 'selection', false,
    async (upstream, model) => {
      const payload = await upstream.json();
      logGeminiUsage('selection', payload.usageMetadata, model);
      const value = JSON.parse(payload.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text || '').join('') || '');
      const meaning = formatVocabularyMeaning(text, value);
      if (typeof value.pronunciation !== 'string' || !value.pronunciation.trim() || !meaning) {
        throw new ApiError(502, 'AI returned an incomplete translation.');
      }
      return { ...value, meaning };
    }, 'AI returned an invalid translation.', getVocabularyMeaningSchema(text));
  response.json({ data: {
    text,
    pronounce: result.pronunciation.trim().replace(/^\/+|\/+$/gu, '').replace(/\s*\/\s*/gu, ' ').replace(/\s+/gu, ' ').trim(),
    meaning: result.meaning.trim(),
  } });
}

export async function translateSegment(request, response) {
  const { text, precedingContext } = await getContext(request);
  const language = getNativeLanguage(request);
  const prompt = `Translate ONLY the English caption below into ${language.name}. Previous context is for understanding word meanings only. Never translate, summarize, or add details from the context. Keep the translation close to the caption's length. Preserve repeated words, hesitations, and incomplete phrases. If the caption ends mid-sentence, leave the ${language.name} unfinished rather than inventing the rest. Return only the translation, with no explanation or markdown. Previous context: ${JSON.stringify(precedingContext)}. Caption to translate: ${JSON.stringify(text)}.`;
  const controller = new AbortController();
  response.on('close', () => controller.abort());
  const { response: upstream, model } = await requestGemini(prompt, true, controller.signal, 'segment');
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.flushHeaders();

  try {
    const decoder = new TextDecoder();
    let buffer = '';
    let output = '';
    let usage;
    const maxTranslationLength = Math.max(80, text.length * 3);
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/u);
      buffer = events.pop();
      for (const event of events) {
        const data = event.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
        if (!data) continue;
        const payload = JSON.parse(data);
        if (payload.usageMetadata) usage = payload.usageMetadata;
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
    logGeminiUsage('segment', usage, model);
    response.write(`data: ${JSON.stringify(output.trim() ? { done: true } : { error: 'AI returned an empty translation.' })}\n\n`);
  } catch {
    if (!response.destroyed) {
      response.write(`data: ${JSON.stringify({ error: 'AI translation was interrupted.' })}\n\n`);
    }
  } finally {
    if (!response.destroyed) response.end();
  }
}
