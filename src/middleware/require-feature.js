import { ApiError } from '../utils/api-error.js';

export function requireFeature(feature) {
  return (request, _response, next) => {
    if (request.user?.role === 'admin' || request.user?.permissions?.[feature] === true) {
      next();
      return;
    }
    next(new ApiError(403, 'You do not have permission for this action.'));
  };
}
