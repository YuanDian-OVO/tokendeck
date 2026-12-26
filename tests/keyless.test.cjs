'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore } = require('../src/core/vault.cjs');
const { UsageStore } = require('../src/core/usage.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');
const { GatewayServer } = require('../src/core/gateway.cjs');
const {
  upstreamAuthHeaders,
  isAnonymousCredential,
  HORDE_ANONYMOUS_KEY
} = require('../src/core/upstream-auth.cjs');
const { testConnectivity } = require('../src/core/connectivity.cjs');

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function success(model) {
  return jsonResponse(200, {
    id: `chatcmpl-${model}`,
    choices: [{ index: 0, message: { role: 'assistant', content: `${model} ok` }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
  });
}

function createVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-keyless-'));
  const vault = new VaultStore({
    filePath: path.join(dir, 'vault.json'),
    secretBox: new FakeSecretBox()
  }).load();
  return { dir, vault };
}

test('upstream auth uses anonymous defaults only for the preset that needs them', () => {
  assert.deepEqual(upstreamAuthHeaders('aihorde', ''), {
    Authorization: `Bearer ${HORDE_ANONYMOUS_KEY}`,
    'Client-Agent': 'TokenDeck:0.3:anonymous'
  });
  assert.deepEqual(upstreamAuthHeaders('ovhcloud', ''), {});
  assert.deepEqual(upstreamAuthHeaders('llm7', ''), {});
  assert.deepEqual(upstreamAuthHeaders('llm7', 'sk-own-key-12345678'), {
    Authorization: 'Bearer sk-own-key-12345678'
  });
  assert.throws(() => upstreamAuthHeaders('deepseek', ''), /API Key/i);
  assert.equal(isAnonymousCredential('ovhcloud', ''), true);
  assert.equal(isAnonymousCredential('ovhcloud', 'sk-own-key-12345678'), false);
  assert.equal(isAnonymousCredential('deepseek', ''), false);
});

test('a keyless entry can be added without a key, stays renderer-safe, and rejects a duplicate anonymous preset', () => {
  const { dir, vault } = createVault();
  try {
    const record = vault.addKey({ providerId: 'ovhcloud', label: 'OVH 免费体验', models: '' });
    assert.equal(vault.getKeySecret(record.id), '');
    const view = vault.listKeyViews().find((entry) => entry.id === record.id);
    assert.equal(view.keyless, true);
    assert.equal(view.anonymous, true);
    assert.equal(view.maskedKey, '免登录');
    assert.equal(JSON.stringify(vault.listKeyViews()).includes('sk-'), false);
    assert.throws(
      () => vault.addKey({ providerId: 'ovhcloud', label: '重复', models: '' }),
      /已经登记/
    );

    const ownKey = vault.addKey({
      providerId: 'llm7',
      label: 'LLM7 自带 Key',
      apiKey: 'sk-own-key-12345678'
    });
    const ownView = vault.listKeyViews().find((entry) => entry.id === ownKey.id);
    assert.equal(ownView.keyless, true);
    assert.equal(ownView.anonymous, false);
    assert.notEqual(ownView.maskedKey, '免登录');

    assert.throws(
      () => vault.updateKey(record.id, { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com' }),
      /需要 API Key/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('testConnectivity allows an empty key for keyless presets and keeps their upstream shape', async () => {
  let captured;
  const fetchImpl = async (url, options) => {
    captured = { url, options };
    return jsonResponse(200, {
      choices: [{ index: 0, message: { role: 'assistant', content: 'OK' } }]
    });
  };
  const horde = await testConnectivity({
    providerId: 'aihorde',
    apiKey: '',
    baseUrl: 'https://oai.aihorde.net/v1',
    models: ['koboldcpp/Llama-3.2-3B-Instruct'],
    fetchImpl
  });
  assert.equal(horde.ok, true);
  assert.equal(captured.options.headers.Authorization, `Bearer ${HORDE_ANONYMOUS_KEY}`);
  assert.equal(captured.options.headers['Client-Agent'], 'TokenDeck:0.3:anonymous');
  assert.equal(JSON.parse(captured.options.body).max_tokens, 16);

  const ovh = await testConnectivity({
    providerId: 'ovhcloud',
    apiKey: '',
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    models: ['gpt-oss-20b'],
    fetchImpl
  });
  assert.equal(ovh.ok, true);
  assert.equal(captured.options.headers.Authorization, undefined);
  assert.equal(JSON.parse(captured.options.body).max_tokens, 8);
});

test('a routed call can fail over from a no-login free entry to a keyed backup', async (t) => {
  const { dir, vault } = createVault();
  const usage = new UsageStore({ filePath: path.join(dir, 'usage.json') }).load();
  const seen = [];
  const gateway = new GatewayServer({
    vault,
    usage,
    now: () => 5000,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      seen.push({ url, headers: options.headers, body });
      if (url.startsWith('https://oai.aihorde.net/')) {
        return jsonResponse(429, { error: { message: 'anonymous queue is busy' } });
      }
      return success('backup-model');
    }
  });
  await gateway.start(0);
  t.after(async () => {
    await gateway.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const free = vault.addKey({
    providerId: 'aihorde',
    label: 'AI Horde 免登录',
    baseUrl: 'https://oai.aihorde.net/v1',
    models: ['koboldcpp/Llama-3.2-3B-Instruct']
  });
  const owned = vault.addKey({
    providerId: 'custom',
    label: 'Backup',
    baseUrl: 'https://backup-keyless.test/v1',
    apiKey: 'sk-backup-keyless-12345678',
    models: ['backup-model']
  });
  const route = vault.addRoute({
    name: 'free-first',
    steps: [
      { keyId: free.id, model: 'koboldcpp/Llama-3.2-3B-Instruct' },
      { keyId: owned.id, model: 'backup-model' }
    ]
  });
  assert.equal(route.compressOnFailover, true);

  const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${vault.getGatewayToken()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'combo:free-first',
      max_tokens: 32,
      messages: [{ role: 'user', content: 'hello' }]
    })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, 'backup-model ok');
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, 'https://oai.aihorde.net/v1/chat/completions');
  assert.equal(seen[0].headers.Authorization, `Bearer ${HORDE_ANONYMOUS_KEY}`);
  assert.equal(seen[0].headers['Client-Agent'], 'TokenDeck:0.3:anonymous');
  assert.equal(seen[0].body.model, 'koboldcpp/Llama-3.2-3B-Instruct');
  assert.equal(seen[0].body.max_tokens, 512);
  assert.equal(seen[1].headers.Authorization, 'Bearer sk-backup-keyless-12345678');
  assert.equal(seen[1].body.model, 'backup-model');
  const recorded = usage.listCalls()[0];
  assert.equal(recorded.routeName, 'free-first');
  assert.equal(recorded.attempts.length, 2);
  assert.equal(recorded.attempts[0].providerId, 'aihorde');
  assert.equal(recorded.attempts[1].providerId, 'custom');
  assert.equal(JSON.stringify(usage.listCalls()).includes('sk-backup-keyless-12345678'), false);
});
