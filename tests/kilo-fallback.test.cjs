'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getProvider, allProviderViews } = require('../src/core/providers.cjs');
const { upstreamAuthHeaders } = require('../src/core/upstream-auth.cjs');
const { GatewayServer, adaptRequestBodyForProvider } = require('../src/core/gateway.cjs');
const { VaultStore } = require('../src/core/vault.cjs');
const { UsageStore } = require('../src/core/usage.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');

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
  const liquid = adaptRequestBodyForProvider(body, 'kilo', 8192);
  assert.equal(liquid.max_completion_tokens, 8192);
  assert.equal(body.max_completion_tokens, 128000);
  assert.equal(adaptRequestBodyForProvider(body, 'kilo', 65536).max_completion_tokens, 32768);
  const unknown = { messages: [], max_completion_tokens: 128000 };
  assert.equal(adaptRequestBodyForProvider(unknown, 'not-a-provider'), unknown);
});

test('gateway applies the discovered per-model output cap before sending a route candidate', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-kilo-cap-'));
  const vault = new VaultStore({ filePath: path.join(dir, 'vault.json'), secretBox: new FakeSecretBox() }).load();
  const usage = new UsageStore({ filePath: path.join(dir, 'usage.json') }).load();
  const modelCatalog = {
    outputLimit(providerId, modelId) {
      return providerId === 'kilo' && modelId === 'liquid/lfm-3-1.7b:free' ? 8192 : null;
    }
  };
  let forwarded = null;
  const gateway = new GatewayServer({
    vault,
    usage,
    modelCatalog,
    fetchImpl: async (_url, options) => {
      forwarded = JSON.parse(options.body);
      return new Response(JSON.stringify({
        id: 'chatcmpl-kilo',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  await gateway.start(0);
  t.after(async () => {
    await gateway.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  vault.addKey({
    providerId: 'kilo',
    label: 'Kilo catalog cap test',
    models: ['liquid/lfm-3-1.7b:free'],
    apiKey: ''
  });
  const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${vault.getGatewayToken()}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: 'liquid/lfm-3-1.7b:free',
      messages: [{ role: 'user', content: 'hi' }],
      max_completion_tokens: 32768,
      max_tokens: 32768
    })
  });
  assert.equal(response.status, 200);
  assert.equal(forwarded.max_completion_tokens, 8192);
  assert.equal(forwarded.max_tokens, 8192);
  assert.equal(forwarded.model, 'liquid/lfm-3-1.7b:free');
});
