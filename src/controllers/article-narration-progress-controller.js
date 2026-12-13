import { createHash } from 'node:crypto';

import { Article } from '../models/Article.js';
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
    sourceHash: createHash('sha256').update(article.content).digest('hex'),
  };
  await article.save();
  response.json({ data: {
    queueIndex: article.narrationProgress.queueIndex,
    text: article.narrationProgress.text,
    offsetSeconds: article.narrationProgress.offsetSeconds,
    ...(article.narrationProgress.segmentIndex != null ? { segmentIndex: article.narrationProgress.segmentIndex } : {}),
    ...(article.narrationProgress.audioStartSegmentIndex != null ? { audioStartSegmentIndex: article.narrationProgress.audioStartSegmentIndex } : {}),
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
