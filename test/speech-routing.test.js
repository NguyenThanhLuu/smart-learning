import assert from 'node:assert/strict';
import test from 'node:test';

import { SpeechRoutingState } from '../src/models/SpeechRoutingState.js';
import { orderSpeechModels, temporarilyAvoidSpeechModel } from '../src/utils/speech-routing.js';

const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

test('shares speech requests between both models while favoring the primary voice', async (context) => {
  let sequence = 0;
  context.mock.method(SpeechRoutingState, 'findOneAndUpdate', async () => ({ sequence: ++sequence }));

  const choices = [];
  for (let index = 0; index < 6; index += 1) {
    choices.push((await orderSpeechModels(models))[0]);
  }
  assert.deepEqual(choices, [models[0], models[0], models[1], models[0], models[0], models[1]]);
});

test('routes new requests away from a temporarily blocked model', async (context) => {
  context.mock.method(SpeechRoutingState, 'findOneAndUpdate', async () => ({
    sequence: 1,
    blockedUntil: { [models[0]]: new Date(Date.now() + 60_000) },
  }));
  assert.deepEqual(await orderSpeechModels(models), [models[1], models[0]]);
});

test('records a quota cooldown for the affected model', async (context) => {
  let update;
  context.mock.method(SpeechRoutingState, 'updateOne', async (...args) => { update = args; });
  await temporarilyAvoidSpeechModel(models[0], 60_000);
  assert.deepEqual(update[0], { _id: 'gemini-tts' });
  assert.ok(update[1].$max[`blockedUntil.${models[0]}`] > new Date());
});
