import { createHash } from 'node:crypto';

import { Article } from '../models/Article.js';
import { getCompleteTranslatedArticle } from './article-ai-controller.js';
import { articleContainsNarrationText } from '../utils/article-narration-source.js';
import { ApiError } from '../utils/api-error.js';

export async function saveArticleNarrationProgress(request, response) {
  const article = await Article.findOne({ _id: request.params.id, user: request.user._id });
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  const text = request.body.text.replace(/\s+/gu, ' ');
  if (!articleContainsNarrationText(article.content, text)) {
    throw new ApiError(400, 'The reading position must belong to this article.');
  }
  article.narrationProgress = {
    queueIndex: request.body.queueIndex,
    text,
    offsetSeconds: request.body.offsetSeconds,
    segmentIndex: request.body.segmentIndex,
    audioStartSegmentIndex: request.body.audioStartSegmentIndex,
    audioId: request.body.audioId,
    provider: request.body.provider,
    edgeText: request.body.edgeText,
    sourceHash: createHash('sha256').update(article.content).digest('hex'),
  };
  await article.save();
  response.json({ data: {
    queueIndex: article.narrationProgress.queueIndex,
    text: article.narrationProgress.text,
    offsetSeconds: article.narrationProgress.offsetSeconds,
    ...(article.narrationProgress.segmentIndex != null ? { segmentIndex: article.narrationProgress.segmentIndex } : {}),
    ...(article.narrationProgress.audioStartSegmentIndex != null ? { audioStartSegmentIndex: article.narrationProgress.audioStartSegmentIndex } : {}),
    ...(article.narrationProgress.audioId ? { audioId: article.narrationProgress.audioId } : {}),
    ...(article.narrationProgress.provider ? { provider: article.narrationProgress.provider } : {}),
    ...(article.narrationProgress.edgeText ? { edgeText: article.narrationProgress.edgeText } : {}),
  } });
}

export async function clearArticleNarrationProgress(request, response) {
  const article = await Article.findOneAndUpdate(
    { _id: request.params.id, user: request.user._id },
    { $unset: { narrationProgress: 1 } },
    { returnDocument: 'after' },
  );
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  response.json({ data: { narrationProgress: null } });
}

export async function saveTranslatedNarrationProgress(request, response) {
  const { article, text: translation } = await getCompleteTranslatedArticle(request);
  const text = request.body.text.replace(/\s+/gu, ' ');
  if (!translation.replace(/\s+/gu, ' ').includes(text)) {
    throw new ApiError(400, 'The listening position must belong to the saved translation.');
  }
  article.translatedNarrationProgress = {
    ...request.body, text,
    sourceHash: createHash('sha256').update(translation).digest('hex'),
  };
  await article.save();
  response.json({ data: { ...request.body, text } });
}

export async function clearTranslatedNarrationProgress(request, response) {
  const article = await Article.findOneAndUpdate(
    { _id: request.params.id, user: request.user._id },
    { $unset: { translatedNarrationProgress: 1 } },
    { returnDocument: 'after' },
  );
  if (!article) throw new ApiError(404, 'Article could not be loaded.');
  response.json({ data: { narrationProgress: null } });
}

export async function saveTranslatedReadingProgress(request, response) {
  const { article, text: translation, language } = await getCompleteTranslatedArticle(request);
  const { segmentIndex } = request.body;
  const words = translation.trim().split(/\s+/u);
  const segment = words.slice(segmentIndex * 65, (segmentIndex + 1) * 65).join(' ');
  if (!segment || segment !== request.body.text.replace(/\s+/gu, ' ').trim()) {
    throw new ApiError(400, 'The reading position must belong to the saved translation.');
  }
  article.translatedReadingProgress = {
    segmentIndex,
    sourceHash: createHash('sha256').update(JSON.stringify([translation, language.code])).digest('hex'),
  };
  await article.save();
  response.json({ data: { segmentIndex } });
}
