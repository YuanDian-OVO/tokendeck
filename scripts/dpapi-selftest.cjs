'use strict';

/**
 * Real Windows DPAPI smoke test. This must run inside Electron, because
 * Electron's safeStorage is what wraps and unwraps the user's login-bound key.
 * It only writes a synthetic key to a temporary directory, then removes it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const { ElectronSecretBox } = require('../src/core/secret-box.cjs');
const { VaultStore } = require('../src/core/vault.cjs');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  await app.whenReady();
  const box = new ElectronSecretBox(safeStorage);
  assert(box.isAvailable(), 'Windows DPAPI 当前不可用，无法执行真机自检。');

  const secret = 'sk-dpapi-selftest-0123456789abcdef';
  const envelope = box.encrypt(secret);
  assert(envelope.scheme === 'dpapi-v1', '密文方案不是 dpapi-v1。');
  assert(typeof envelope.data === 'string' && envelope.data.length > 0, '密文为空。');
  assert(!envelope.data.includes(secret), '密文信封包含明文。');
  assert(box.decrypt(envelope) === secret, 'DPAPI 加解密往返不一致。');

  const scratchRoot = path.join(__dirname, '..', '.tmp');
  fs.mkdirSync(scratchRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratchRoot, 'dpapi-'));
  try {
    const filePath = path.join(dir, 'vault.json');
    const store = new VaultStore({ filePath, secretBox: box }).load();
    const record = store.addKey({
      providerId: 'custom',
      label: 'DPAPI self-test',
      baseUrl: 'https://example.invalid/v1',
      apiKey: secret,
      models: ['selftest']
    });
    const raw = fs.readFileSync(filePath, 'utf8');
    assert(!raw.includes(secret), '保险库文件包含明文密钥。');
    const saved = JSON.parse(raw);
    assert(saved.keys[0].secret.scheme === 'dpapi-v1', '保险库没有使用 DPAPI 信封。');

    const reopened = new VaultStore({ filePath, secretBox: box }).load();
    assert(reopened.getKeySecret(record.id) === secret, '重新打开保险库后无法还原密钥。');
    console.log('TokenDeck DPAPI self-test passed: Electron safeStorage -> dpapi-v1 vault -> reopen.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

run().then(
  () => app.exit(0),
  (error) => {
    console.error(`TokenDeck DPAPI self-test FAILED: ${error && error.stack ? error.stack : error}`);
    app.exit(1);
  }
);
