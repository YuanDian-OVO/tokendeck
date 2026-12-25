'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore, VaultError, DEFAULT_GATEWAY_PORT } = require('../src/core/vault.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-vault-'));
  const filePath = path.join(dir, 'vault.json');
  const box = new FakeSecretBox();
  let tick = 0;
  const store = new VaultStore({
    filePath,
    secretBox: box,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)),
    idFactory: () => `key-${Math.random().toString(36).slice(2)}`
  }).load();
  return {
    dir,
    filePath,
    box,
    store,
    reopen: (boxOverride = box) =>
      new VaultStore({ filePath, secretBox: boxOverride, now: () => new Date(Date.UTC(2026, 0, 2)) }).load(),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('new vault: gateway defaults, encrypted gateway token, no plaintext in file', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const raw = fs.readFileSync(f.filePath, 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.keys, []);
  assert.equal(parsed.settings.gateway.enabled, true);
  assert.equal(parsed.settings.gateway.port, DEFAULT_GATEWAY_PORT);
  assert.equal(parsed.settings.gateway.token.scheme, 'test-aes-256-gcm');
  const token = f.store.getGatewayToken();
  assert.match(token, /^td_[A-Za-z0-9_-]+$/);
  assert.equal(raw.includes(token), false);
  assert.equal(f.reopen().getGatewayToken(), token);
});

test('addKey stores DPAPI-envelope ciphertext and returns no plaintext view', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const secret = 'sk-vault-secret-12345678';
  const record = f.store.addKey({
    providerId: 'deepseek',
    label: '工作账号',
    apiKey: secret,
    models: 'deepseek-chat\ndeepseek-reasoner'
  });
  assert.equal(record.providerId, 'deepseek');
  assert.equal(record.baseUrl, 'https://api.deepseek.com');
  assert.deepEqual(record.models, ['deepseek-chat', 'deepseek-reasoner']);
  assert.equal(record.secret.scheme, 'test-aes-256-gcm');
  assert.equal(JSON.stringify(record.secret).includes(secret), false);
  const raw = fs.readFileSync(f.filePath, 'utf8');
  assert.equal(raw.includes(secret), false);
  assert.ok(raw.includes('test-aes-256-gcm'));
  const view = f.store.listKeyViews()[0];
  assert.equal(view.maskedKey, '••••••••5678');
  assert.equal('secret' in view, false);
  assert.equal('apiKey' in view, false);
  assert.equal(f.store.getKeySecret(record.id), secret);
  assert.equal(f.reopen().getKeySecret(record.id), secret);
});

test('addKey validates input and rejects duplicates within the same provider + base URL', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const base = { providerId: 'custom', baseUrl: 'https://relay.example/v1', apiKey: 'sk-duplicate-123456', models: ['m'] };
  f.store.addKey(base);
  assert.throws(() => f.store.addKey(base), /已经登记/);
  assert.doesNotThrow(() => f.store.addKey({ ...base, providerId: 'deepseek' }));
  assert.throws(() => f.store.addKey({ ...base, apiKey: 'short' }), /太短/);
  assert.throws(() => f.store.addKey({ ...base, providerId: 'missing' }), /未知的服务商/);
  assert.equal(f.store.listKeyViews().length, 2);
});

test('updateKey keeps check/quota for label changes and invalidates them on connection edits', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const rec = f.store.addKey({ providerId: 'deepseek', apiKey: 'sk-update-12345678', models: ['deepseek-chat'] });
  f.store.updateKeyCheck(rec.id, { ok: true, status: 'ok' });
  f.store.updateKeyQuota(rec.id, { ok: true, summary: 'CNY 1.00' });
  f.store.updateKey(rec.id, { label: '新标签' });
  let view = f.store.listKeyViews()[0];
  assert.equal(view.label, '新标签');
  assert.equal(view.lastCheck.ok, true);
  assert.equal(view.lastQuota.summary, 'CNY 1.00');

  f.store.updateKey(rec.id, { baseUrl: 'https://relay.example/v1' });
  view = f.store.listKeyViews()[0];
  assert.equal(view.baseUrl, 'https://relay.example/v1');
  assert.equal(view.lastCheck, null);
  assert.equal(view.lastQuota, null);

  // An empty apiKey in edit mode keeps the stored secret.
  const before = f.store.getKeySecret(rec.id);
  f.store.updateKey(rec.id, { apiKey: '   ' });
  assert.equal(f.store.getKeySecret(rec.id), before);

  f.store.updateKey(rec.id, { apiKey: 'sk-replaced-12345678' });
  assert.equal(f.store.getKeySecret(rec.id), 'sk-replaced-12345678');
});

test('removeKey, clearKeys and key enabled state persist', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const a = f.store.addKey({ providerId: 'deepseek', apiKey: 'sk-remove-a-123456', models: ['m'] });
  const b = f.store.addKey({ providerId: 'deepseek', apiKey: 'sk-remove-b-123456', models: ['m'] });
  f.store.setKeyEnabled(a.id, false);
  assert.equal(f.store.listKeyViews().find((item) => item.id === a.id).enabled, false);
  assert.equal(f.reopen().listKeyViews().find((item) => item.id === a.id).enabled, false);
  f.store.removeKey(b.id);
  assert.equal(f.store.listKeyViews().length, 1);
  assert.throws(() => f.store.removeKey('missing'), /找不到/);
  assert.equal(f.store.clearKeys(), 1);
  assert.equal(f.store.listKeyViews().length, 0);
});

test('corrupt or unsupported vault files throw without overwriting data', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const corrupt = '{ not valid json';
  fs.writeFileSync(f.filePath, corrupt);
  assert.throws(() => f.reopen(), (error) => error instanceof VaultError && /不是有效的 JSON/.test(error.message));
  assert.equal(fs.readFileSync(f.filePath, 'utf8'), corrupt);
  fs.writeFileSync(f.filePath, JSON.stringify({ version: 2, keys: [] }));
  assert.throws(() => f.reopen(), VaultError);
  assert.equal(fs.readFileSync(f.filePath, 'utf8'), JSON.stringify({ version: 2, keys: [] }));
});

test('unreadable secret is surfaced and the gateway token rotates instead of returning a dead value', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const rec = f.store.addKey({ providerId: 'deepseek', apiKey: 'sk-unreadable-123456', models: ['m'] });
  const oldToken = f.store.getGatewayToken();
  const otherBox = new FakeSecretBox();
  const reopened = f.reopen(otherBox);
  assert.equal(reopened.listKeyViews()[0].unreadable, true);
  assert.throws(() => reopened.getKeySecret(rec.id));
  const newToken = reopened.getGatewayToken();
  assert.notEqual(newToken, oldToken);
  assert.match(newToken, /^td_/);
});

test('gateway enabled/port/token settings persist and validate', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  f.store.setGatewayEnabled(false);
  f.store.setGatewayPort(9001);
  assert.equal(f.reopen().getGatewayEnabled(), false);
  assert.equal(f.reopen().getGatewayPort(), 9001);
  assert.throws(() => f.store.setGatewayPort(80), /1024–65535/);
  const first = f.store.getGatewayToken();
  const second = f.store.rotateGatewayToken();
  assert.notEqual(first, second);
  assert.equal(f.store.getGatewayToken(), second);
  assert.equal(f.store.listKeyRecords().length, 0);
});
