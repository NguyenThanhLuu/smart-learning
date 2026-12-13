import { Article } from '../models/Article.js';
import { ArticleNarrationChunk } from '../models/ArticleNarrationChunk.js';
import { ArticleTranslationChunk } from '../models/ArticleTranslationChunk.js';
import { ApiError } from '../utils/api-error.js';
import { normalizeArticleContent } from '../utils/normalize-article-content.js';
import {
  serializeArticle,
  serializeArticleSummary,
} from '../utils/serializers.js';

const ARTICLE_PREVIEW_LENGTH = 1200;

export async function listArticles(request, response) {
  if (request.query?.view === 'summary') {
    const articles = await Article.aggregate([
      { $match: { user: request.user._id } },
      { $sort: { createdAt: -1 } },
      {
        $project: {
          title: 1,
          highlightTo: 1,
          user: 1,
          createdAt: 1,
          updatedAt: 1,
          preview: {
            $substrCP: [
              { $ifNull: ['$content', ''] },
              0,
              ARTICLE_PREVIEW_LENGTH,
            ],
          },
        },
      },
    ]);

    response.json({ data: articles.map(serializeArticleSummary) });
    return;
  }

  const articles = await Article.find({ user: request.user._id })
    .sort({ createdAt: -1 })
    .populate('user', 'name createdAt');

  response.json({ data: articles.map(serializeArticle) });
}

export async function getArticle(request, response) {
  const article = await Article.findOne({
    _id: request.params.id,
    user: request.user._id,
  });

  if (!article) {
    throw new ApiError(404, 'Article could not be loaded.');
  }

  response.json({ data: serializeArticle(article) });
}

export async function createArticle(request, response) {
  const article = await Article.create({
    title: request.body.title,
    content: normalizeArticleContent(request.body.content),
    user: request.user._id,
  });

  response.status(201).json({ data: serializeArticle(article) });
}

export async function updateArticle(request, response) {
  if (typeof request.body?.highlightTo !== 'string') {
    throw new ApiError(400, 'highlightTo must be a string.');
  }

  const article = await Article.findOneAndUpdate(
    { _id: request.params.id, user: request.user._id },
    { highlightTo: request.body.highlightTo },
    { returnDocument: 'after', runValidators: true }
  );

  if (!article) {
    throw new ApiError(404, 'Article could not be updated.');
  }

  response.json({ data: serializeArticle(article) });
}

export async function deleteArticle(request, response) {
  const article = await Article.findOneAndDelete({
    _id: request.params.id,
    user: request.user._id,
  });

  if (!article) {
    throw new ApiError(404, 'Article could not be deleted.');
  }

  await Promise.all([
    ArticleTranslationChunk.deleteMany({ article: article._id, user: request.user._id }),
    ArticleNarrationChunk.deleteMany({ article: article._id, user: request.user._id }),
  ]);
  response.json({ data: { id: article.id } });
}
