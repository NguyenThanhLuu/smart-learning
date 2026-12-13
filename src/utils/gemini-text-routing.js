import mongoose from 'mongoose';

import { GeminiTextRoutingState } from '../models/GeminiTextRoutingState.js';

const ROUTING_ID = 'gemini-text';
const PRIMARY_WEIGHT = 2;

export function chooseGeminiTextOrder(models, sequence, blockedUntil = {}, now = Date.now()) {
  if (models.length < 2) return models;
  const [primary, fallback] = models;
  const preferred = sequence % (PRIMARY_WEIGHT + 1) === 0 ? fallback : primary;
  const other = preferred === primary ? fallback : primary;
  const blocked = (model) => new Date(
    (blockedUntil instanceof Map ? blockedUntil.get(model) : blockedUntil[model]) || 0,
  ).getTime() > now;
  return blocked(preferred) && !blocked(other) ? [other, preferred] : [preferred, other];
}

export async function orderGeminiTextModels(models) {
  if (models.length < 2 || mongoose.connection.readyState !== 1) return models;
  try {
    const state = await GeminiTextRoutingState.findOneAndUpdate(
      { _id: ROUTING_ID },
      { $inc: { sequence: 1 } },
      { upsert: true, returnDocument: 'after', lean: true, maxTimeMS: 1000 },
    );
    return chooseGeminiTextOrder(models, state.sequence, state.blockedUntil);
  } catch (error) {
    console.warn('Shared Gemini text routing is unavailable', { errorName: error?.name });
    return models;
  }
}

export async function temporarilyAvoidGeminiTextModel(model, durationMs) {
  if (mongoose.connection.readyState !== 1) return;
  try {
    await GeminiTextRoutingState.updateOne(
      { _id: ROUTING_ID },
      { $max: { [`blockedUntil.${model}`]: new Date(Date.now() + durationMs) } },
      { maxTimeMS: 1000 },
    );
  } catch (error) {
    console.warn('Shared Gemini text cooldown could not be saved', { model, errorName: error?.name });
  }
}
