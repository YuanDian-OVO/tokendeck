'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getProvider, allProviderViews } = require('../src/core/providers.cjs');
const { upstreamAuthHeaders } = require('../src/core/upstream-auth.cjs');
const { adaptRequestBodyForProvider } = require('../src/core/gateway.cjs');

test('Kilo is an anonymous OpenAI-compatible preset with the documented auto-free model', () => {
  const provider = getProvider('kilo');
  assert.equal(provider.keyless, true);
  assert.equal(provider.baseUrl, 'https://api.kilo.ai/api/gateway/v1');
  assert.deepEqual(provider.defaultModels, ['kilo-auto/free']);
  assert.equal(provider.maxCompletionTokens, 32768);
  assert.equal(allProviderViews().find((item) => item.id === 'kilo').hasBalance, false);
  assert.deepEqual(upstreamAuthHeaders('kilo', ''), {});
  assert.deepEqual(upstreamAuthHeaders('kilo', 'sk-own-kilo-key-12345678'), {
    Authorization: 'Bearer sk-own-kilo-key-12345678'
  });
});

test('output-token caps adapt DSH defaults without mutating the client body', () => {
  const body = { model: 'combo:daily', messages: [], max_completion_tokens: 128000 };
  const kilo = adaptRequestBodyForProvider(body, 'kilo');
  assert.equal(kilo.max_completion_tokens, 32768);
  assert.equal(body.max_completion_tokens, 128000);

  const horde = adaptRequestBodyForProvider(
    { messages: [], max_completion_tokens: 128000, max_tokens: 65536 },
    'aihorde'
  );
  assert.equal(horde.max_completion_tokens, 2048);
  assert.equal(horde.max_tokens, 2048);

  const small = { messages: [], max_completion_tokens: 512 };
  assert.equal(adaptRequestBodyForProvider(small, 'kilo'), small);
  const unknown = { messages: [], max_completion_tokens: 128000 };
  assert.equal(adaptRequestBodyForProvider(unknown, 'not-a-provider'), unknown);
});
