import { ApiError } from '../utils/api-error.js';

export function conversationHistory(Model, serialize, scope = {}) {
  const owned = (request) => ({ ...scope, user: request.user._id });
  const item = (request) => ({ ...owned(request), _id: request.params.id });
  const missing = () => new ApiError(404, 'Conversation could not be found.');

  return {
    async rename(request, response) {
      const session = await Model.findOneAndUpdate(item(request), { $set: { title: request.body.title } }, {
        returnDocument: 'after', runValidators: true, timestamps: false,
      });
      if (!session) throw missing();
      response.json({ data: serialize(session) });
    },
    async remove(request, response) {
      const { deletedCount } = await Model.deleteOne(item(request));
      if (!deletedCount) throw missing();
      response.status(204).end();
    },
    async clear(request, response) {
      await Model.deleteMany(owned(request));
      response.status(204).end();
    },
  };
}
