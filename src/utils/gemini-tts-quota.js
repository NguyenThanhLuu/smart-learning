import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { GeminiTtsQuota } from '../models/GeminiTtsQuota.js';

const local = new Map();
const dayKey = (now) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(now);
const limit = (name, fallback) => Math.max(1, Number(process.env[name]) || fallback);
export function estimateSpeechTokens(text) {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 2) + 128;
}
export function resetLocalTtsQuota() { local.clear(); }
export function millisecondsUntilTtsReset(now = Date.now()) {
  const day = dayKey(now);
  let left = now;
  let right = now + 26 * 3600000;
  while (right - left > 1000) {
    const middle = Math.floor((left + right) / 2);
    if (dayKey(middle) === day) left = middle;
    else right = middle;
  }
  return right - now;
}

export async function reserveTtsQuota(model, tokens, now = Date.now(), reservationId = randomUUID()) {
  const day = dayKey(now);
  const rpm = limit('GEMINI_TTS_RPM', 3);
  const tpm = limit('GEMINI_TTS_TPM', 10000);
  const rpd = limit('GEMINI_TTS_RPD', 10);
  if (mongoose.connection.readyState !== 1) {
    if (process.env.NODE_ENV === 'production') return false;
    // Used without a database in local development and isolated tests.
    const state = local.get(model) || { day, dayRequests: 0, recent: [], blockedUntil: 0 };
    if (state.day !== day) { state.day = day; state.dayRequests = 0; }
    state.recent = state.recent.filter((entry) => entry.at > now - 60000);
    local.set(model, state);
    if (state.blockedUntil > now || state.dayRequests >= rpd || state.recent.length >= rpm ||
      state.recent.reduce((sum, entry) => sum + entry.tokens, tokens) > tpm) return false;
    state.dayRequests += 1;
    state.recent.push({ id: reservationId, at: now, tokens });
    return true;
  }
  try {
    await GeminiTtsQuota.updateOne({ _id: model }, { $setOnInsert: { day, dayRequests: 0, recent: [], blockedUntil: 0 } }, { upsert: true, maxTimeMS: 1500 });
    const recent = { $filter: { input: { $ifNull: ['$recent', []] }, as: 'entry', cond: { $gt: ['$$entry.at', now - 60000] } } };
    const count = { $cond: [{ $eq: ['$day', day] }, '$dayRequests', 0] };
    const result = await GeminiTtsQuota.findOneAndUpdate({
      _id: model, blockedUntil: { $lte: now },
      $expr: { $and: [
        { $lt: [count, rpd] }, { $lt: [{ $size: recent }, rpm] },
        { $lte: [{ $add: [{ $sum: { $map: { input: recent, as: 'entry', in: '$$entry.tokens' } } }, tokens] }, tpm] },
      ] },
    }, [{ $set: { day, dayRequests: { $add: [count, 1] }, recent: { $concatArrays: [recent, [{ id: reservationId, at: now, tokens }]] } } }],
    { returnDocument: 'after', updatePipeline: true, maxTimeMS: 1500 });
    return Boolean(result);
  } catch (error) {
    console.warn('TTS quota reservation failed', { errorName: error.name });
    return false;
  }
}

export async function blockTtsModel(model, milliseconds) {
  const until = Date.now() + Math.max(1000, milliseconds);
  const state = local.get(model);
  if (state) state.blockedUntil = until;
  if (mongoose.connection.readyState === 1) {
    await GeminiTtsQuota.updateOne({ _id: model }, { $max: { blockedUntil: until } }, { maxTimeMS: 1500 }).catch(() => {});
  }
}

export async function settleTtsTokens(model, reservation, tokens) {
  if (!Number.isFinite(tokens) || tokens < 0) return;
  const field = typeof reservation === 'string' ? 'id' : 'at';
  const entry = local.get(model)?.recent.find((item) => item[field] === reservation);
  if (entry) entry.tokens = tokens;
  if (mongoose.connection.readyState === 1) {
    await GeminiTtsQuota.updateOne({ _id: model, ['recent.' + field]: reservation },
      { $set: { 'recent.$.tokens': tokens } }, { maxTimeMS: 1500 }).catch(() => {});
  }
}
