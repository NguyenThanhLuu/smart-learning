import { SpeechRoutingState } from '../models/SpeechRoutingState.js';

const ROUTING_ID = 'gemini-tts';
const PRIMARY_WEIGHT = 2;
let localSequence = 0;
const localBlockedUntil = new Map();

export async function orderSpeechModels(models) {
  if (models.length < 2) return models;

  let sequence;
  let blockedUntil;
  try {
    const state = await SpeechRoutingState.findOneAndUpdate(
      { _id: ROUTING_ID },
      { $inc: { sequence: 1 } },
      { upsert: true, returnDocument: 'after', lean: true },
    );
    sequence = state.sequence;
    blockedUntil = state.blockedUntil || {};
  } catch (error) {
    console.warn('Shared speech routing is unavailable', { errorName: error?.name });
    sequence = ++localSequence;
    blockedUntil = Object.fromEntries(localBlockedUntil);
  }

  const [primary, fallback] = models;
  const preferred = sequence % (PRIMARY_WEIGHT + 1) === 0 ? fallback : primary;
  const other = preferred === primary ? fallback : primary;
  const now = Date.now();
  const isBlocked = (model) => new Date(
    (blockedUntil instanceof Map ? blockedUntil.get(model) : blockedUntil[model]) || 0,
  ).getTime() > now;
  return isBlocked(preferred) && !isBlocked(other) ? [other, preferred] : [preferred, other];
}

export async function temporarilyAvoidSpeechModel(model, durationMs) {
  const until = new Date(Date.now() + durationMs);
  localBlockedUntil.set(model, until);
  try {
    await SpeechRoutingState.updateOne(
      { _id: ROUTING_ID },
      { $max: { [`blockedUntil.${model}`]: until } },
    );
  } catch (error) {
    console.warn('Shared speech cooldown could not be saved', { model, errorName: error?.name });
  }
}
