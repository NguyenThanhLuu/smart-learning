import assert from 'node:assert/strict';
import test from 'node:test';

import { publicLookup } from '../src/controllers/pdf-resource-controller.js';

function resolveAddress(options, addresses, lookupError) {
  return new Promise((resolve) => {
    publicLookup('example.com', options, (error, address, family) => {
      resolve({ error, address, family });
    }, (_hostname, _settings, callback) => callback(lookupError, addresses));
  });
}

test('returns a list when Node requests all DNS addresses for a PDF', async () => {
  const address = { address: '93.184.215.14', family: 4 };
  assert.deepEqual(await resolveAddress({ all: true }, [address]),
    { error: null, address: [address], family: undefined });
  assert.deepEqual(await resolveAddress({ all: false }, [address]),
    { error: null, address: address.address, family: 4 });
});

test('rejects missing and private DNS addresses with a readable message', async () => {
  for (const addresses of [[{ address: undefined, family: 4 }], [{ address: '127.0.0.1', family: 4 }], []]) {
    const result = await resolveAddress({ all: true }, addresses);
    assert.equal(result.error.statusCode, 422);
    assert.match(result.error.message, /public server/u);
  }
  const failedLookup = await resolveAddress({ all: true }, null, new Error('ENOTFOUND'));
  assert.equal(failedLookup.error.statusCode, 422);
  assert.match(failedLookup.error.message, /Check the link/u);
});
