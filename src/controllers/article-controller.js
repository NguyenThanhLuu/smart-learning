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

const normalizeTitle = (title) => title.trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en');
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

async function assertUniqueTitle(user, title, excludedId) {
  const normalizedTitle = normalizeTitle(title);
  const titlePattern = `^\\s*${escapeRegex(title.trim().replace(/\s+/gu, ' ')).replace(/ /gu, '\\s+')}\\s*$`;
  const conflict = await Article.exists({
    user,
    ...(excludedId ? { _id: { $ne: excludedId } } : {}),
    $or: [
      { normalizedTitle },
      { normalizedTitle: { $exists: false }, title: { $regex: titlePattern, $options: 'i' } },
    ],
  });
  if (conflict) throw new ApiError(409, 'An article with this title already exists. Choose another title.');
  return normalizedTitle;
}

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
  const normalizedTitle = await assertUniqueTitle(request.user._id, request.body.title);
  const article = await Article.create({
    title: request.body.title,
    normalizedTitle,
    content: normalizeArticleContent(request.body.content),
    user: request.user._id,
  });

  response.status(201).json({ data: serializeArticle(article) });
}

export async function updateArticle(request, response) {
  const update = request.body.title !== undefined
    ? { title: request.body.title,
      normalizedTitle: await assertUniqueTitle(request.user._id, request.body.title, request.params.id) }
    : { highlightTo: request.body.highlightTo };
  const article = await Article.findOneAndUpdate(
    { _id: request.params.id, user: request.user._id },
    update,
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
