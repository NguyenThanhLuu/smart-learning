import { estimateSpeechTokens, reserveTtsQuota, blockTtsModel, millisecondsUntilTtsReset, settleTtsTokens } from './gemini-tts-quota.js';
import { randomUUID } from 'node:crypto';
import { geminiSpeechStyle, resolveGeminiTtsVoice } from './gemini-tts-voices.js';

export function speechModels() {
  const primary = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-tts';
  const secondary = process.env.GEMINI_TTS_FALLBACK_MODEL?.trim() ?? 'gemini-3.8-flash-lite-tts';
  return [...new Set([primary, secondary].filter(Boolean))];
}

async function* events(body, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      if (signal.aborted) throw signal.reason;
      const result = await reader.read();
      pending = (pending + decoder.decode(result.value, { stream: !result.done })).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = pending.indexOf('\n\n')) >= 0) {
        const packet = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        const data = packet.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (data && data !== '[DONE]') {
          const event = JSON.parse(data);
          event.event_type ||= packet.split('\n').find((line) => line.startsWith('event:'))?.slice(6).trim();
          yield event;
        }
      }
      if (pending.length > 8 * 1024 * 1024) throw new Error('Speech event is too large.');
      if (result.done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* streamGeminiSpeech({ text, language, signal, fallbackOnly = false, geminiTtsVoice }) {
  const voice = resolveGeminiTtsVoice(geminiTtsVoice);
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return;
  const tokens = estimateSpeechTokens(text);
  if (tokens > 7000) throw new Error('The speech block is too large.');
  const models = speechModels();
  for (const model of (fallbackOnly ? models.slice(1) : models)) {
    if (signal.aborted) throw signal.reason;
    const reservedAt = Date.now();
    const reservationId = randomUUID();
    if (!await reserveTtsQuota(model, tokens, reservedAt, reservationId)) continue;
    const attempt = new AbortController();
    const combined = AbortSignal.any([signal, attempt.signal]);
    let timer = setTimeout(() => attempt.abort(new Error('Speech start timed out.')), 30000);
    const total = setTimeout(() => attempt.abort(new Error('Speech generation timed out.')), 180000);
    let bytes = 0;
    let completed = false;
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST', signal: combined,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          model, stream: true, store: false,
          input: [{ type: 'user_input', content: [{ type: 'text', text,
            annotations: [{ type: 'speech_metadata', style: geminiSpeechStyle(language) }] }] }],
          response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
          generation_config: { speech_config: [{ voice }], max_output_tokens: 16384 },
        }),
      });
      if (!response.ok) {
        if (response.status === 429) {
          const error = await response.json().catch(() => ({}));
          const daily = /requestsperday|requests_per_day|per day/i.test(JSON.stringify(error));
          const retry = Number(response.headers.get('retry-after')) * 1000 || 60000;
          await blockTtsModel(model, daily ? millisecondsUntilTtsReset() : retry);
        }
        await response.body?.cancel().catch(() => {});
        continue;
      }
      for await (const event of events(response.body, combined)) {
        const type = event.event_type || event.type;
        if (type === 'error' || event.interaction?.status === 'failed') throw new Error('Speech generation failed.');
        const reason = event.interaction?.finish_reason || event.step?.finish_reason || event.finish_reason;
        if (reason && !['STOP', 'stop'].includes(reason)) throw new Error('Speech was cut short.');
        if (type === 'interaction.completed' || type === 'interaction.complete') {
          completed = true;
          const usage = event.interaction?.usage || event.usage || {};
          await settleTtsTokens(model, reservationId,
            usage.total_input_tokens ?? usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount);
          console.info('Article TTS generated', { model, inputTokensReserved: tokens,
            audioSeconds: Math.round(bytes / 48000), usage });
        }
        if (event.delta?.type !== 'audio' || !event.delta.data) continue;
        clearTimeout(timer);
        timer = setTimeout(() => attempt.abort(new Error('Speech stream stalled.')), 30000);
        const audio = Buffer.from(event.delta.data, 'base64');
        if (!bytes && audio.subarray(0, 4).toString() === 'RIFF') throw new Error('Unexpected speech format.');
        bytes += audio.length;
        if (bytes > 30 * 1024 * 1024) throw new Error('Speech audio is too large.');
        // Keep individual SSE packets small on memory-constrained clients.
        for (let at = 0; at < audio.length; at += 48000) {
          yield { type: 'audio', audio: audio.subarray(at, at + 48000).toString('base64'), model, voice, sampleRate: 24000 };
        }
      }
      if (!bytes || !completed || bytes % 2) throw new Error('The speech stream did not complete.');
      yield { type: 'complete', model, voice, duration: bytes / 48000 };
      return;
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn('Article TTS stream failed', { model, errorName: error.name, partialAudio: bytes > 0 });
      // Never concatenate a fresh model's audio onto a partial generation.
      if (bytes) {
        error.retryWithFallback = !fallbackOnly && model === models[0] && models.length > 1;
        throw error;
      }
    } finally {
      clearTimeout(timer);
      clearTimeout(total);
      attempt.abort();
    }
  }
}
