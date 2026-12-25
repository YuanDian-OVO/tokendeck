'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ElectronSecretBox, FakeSecretBox } = require('../src/core/secret-box.cjs');

const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`protected:${value}`, 'utf8'),
  decryptString: (buffer) => buffer.toString('utf8').slice('protected:'.length)
};

test('ElectronSecretBox uses dpapi-v1 on Windows and hides the plaintext', () => {
  const box = new ElectronSecretBox(fakeSafeStorage, 'win32');
  assert.equal(box.isAvailable(), true);
  const envelope = box.encrypt('sk-test-12345678');
  assert.equal(envelope.scheme, 'dpapi-v1');
  assert.equal(envelope.data.includes('sk-test-12345678'), false);
  assert.equal(box.decrypt(envelope), 'sk-test-12345678');
});

test('ElectronSecretBox refuses non-Windows platforms without a plaintext fallback', () => {
  const box = new ElectronSecretBox(fakeSafeStorage, 'linux');
  assert.equal(box.isAvailable(), false);
  assert.throws(() => box.encrypt('sk-test-12345678'), /DPAPI 当前不可用/);
  assert.throws(() => box.decrypt({ scheme: 'other', data: 'eA==' }), /未知的密钥保护格式/);
});

test('FakeSecretBox is authenticated, test-only AES-GCM and rejects tampering', () => {
  const box = new FakeSecretBox();
  const envelope = box.encrypt('sk-test-12345678');
  assert.equal(box.scheme, 'test-aes-256-gcm');
  assert.equal(box.decrypt(envelope), 'sk-test-12345678');
  const tampered = { ...envelope, data: Buffer.from(envelope.data, 'base64').subarray(0, 20).toString('base64') };
  assert.throws(() => box.decrypt(tampered));
});
