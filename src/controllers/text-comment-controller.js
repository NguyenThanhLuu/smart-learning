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
