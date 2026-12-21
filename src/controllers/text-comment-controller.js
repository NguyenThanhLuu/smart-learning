import mongoose from 'mongoose';
import { Article } from '../models/Article.js';
import { WritingSession } from '../models/WritingSession.js';
import { ApiError } from '../utils/api-error.js';
import { serializeTextComment } from '../utils/serializers.js';

function makeComment({ start, quote, body }, source, text) {
  if (text?.slice(start, start + quote.length) !== quote) {
    throw new ApiError(400, 'The selected text could not be found. Select it again.');
  }
  return { _id: new mongoose.Types.ObjectId(), source, start, quote, body, createdAt: new Date() };
}

export async function addArticleComment(request, response) {
  const filter = { _id: request.params.id, user: request.user._id };
  const article = await Article.findOne(filter, 'content');
  if (!article) throw new ApiError(404, 'Article could not be found.');
  // Match the reader's line endings. Offsets include timestamps and speaker markers.
  const comment = makeComment(request.body, 'content', article.content.replace(/\r\n?/g, '\n'));
  const result = await Article.updateOne(filter, { $push: { comments: comment } }, { runValidators: true });
  if (!result.matchedCount) throw new ApiError(404, 'Article could not be found.');
  response.status(201).json({ data: serializeTextComment(comment) });
}

function writingSource(message, source) {
  if (source === 'text') return message.text;
  if (source === 'correctedAnswer') return message.correctedAnswer?.trim().replace(/\s+/gu, ' ');
  const correction = message.corrections[Number(source.split(':')[1])];
  return correction && correction.original + ' → ' + correction.suggestion;
}

export async function changeArticleComment(request, response) {
  const { id, commentId } = request.params;
  const deleting = request.method === 'DELETE';
  const result = await Article.updateOne(
    { _id: id, user: request.user._id, 'comments._id': commentId },
    deleting ? { $pull: { comments: { _id: commentId } } }
      : { $set: { 'comments.$.body': request.body.body } },
    { runValidators: true },
  );
  if (!result.matchedCount) throw new ApiError(404, 'This comment could not be found.');
  response.json({ data: { id: commentId, ...(!deleting && { body: request.body.body }) } });
}

export async function changeWritingComment(request, response) {
  const { id, messageId, commentId } = request.params;
  const deleting = request.method === 'DELETE';
  const result = await WritingSession.updateOne(
    { _id: id, user: request.user._id,
      messages: { $elemMatch: { _id: messageId, 'comments._id': commentId } } },
    deleting ? { $pull: { 'messages.$.comments': { _id: commentId } } }
      : { $set: { 'messages.$[message].comments.$[comment].body': request.body.body } },
    { runValidators: true, ...(!deleting && {
      arrayFilters: [{ 'message._id': messageId }, { 'comment._id': commentId }],
    }) },
  );
  if (!result.matchedCount) throw new ApiError(404, 'This comment could not be found.');
  response.json({ data: { id: commentId, ...(!deleting && { body: request.body.body }) } });
}

export async function addWritingComment(request, response) {
  const { messageId, source } = request.body;
  const filter = { _id: request.params.id, user: request.user._id, 'messages._id': messageId };
  const session = await WritingSession.findOne(filter, { 'messages.$': 1 });
  if (!session) throw new ApiError(404, 'This message could not be found.');
  const comment = makeComment(request.body, source, writingSource(session.messages[0], source));
  const result = await WritingSession.updateOne(filter,
    { $push: { 'messages.$.comments': comment } }, { runValidators: true });
  if (!result.matchedCount) throw new ApiError(404, 'This message could not be found.');
  response.status(201).json({ data: serializeTextComment(comment) });
}
