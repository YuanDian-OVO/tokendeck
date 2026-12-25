'use strict';

const crypto = require('node:crypto');

/**
 * Adapter around Electron's safeStorage. On Windows, Electron's safeStorage
 * uses DPAPI and ties the encrypted bytes to the current Windows user's login
 * credentials. TokenDeck intentionally refuses to fall back to plaintext.
 */
class ElectronSecretBox {
  constructor(safeStorage, platform = process.platform) {
    this.safeStorage = safeStorage;
    this.platform = platform;
    this.scheme = 'dpapi-v1';
  }

  isAvailable() {
    try {
      return this.platform === 'win32' && this.safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  encrypt(plaintext) {
    if (!this.isAvailable()) {
      throw new Error('Windows DPAPI 当前不可用，密钥没有保存。');
    }
    return {
      scheme: this.scheme,
      data: this.safeStorage.encryptString(String(plaintext)).toString('base64')
    };
  }

  decrypt(envelope) {
    if (!envelope || envelope.scheme !== this.scheme) {
      throw new Error('未知的密钥保护格式。');
    }
    return this.safeStorage.decryptString(Buffer.from(String(envelope.data), 'base64'));
  }
}

/**
 * A portable authenticated-encryption box for tests only. It is NOT used by
 * the desktop app: test keys never touch DPAPI or the real vault.
 */
class FakeSecretBox {
  constructor() {
    this.key = crypto.randomBytes(32);
    this.scheme = 'test-aes-256-gcm';
  }

  isAvailable() {
    return true;
  }

  encrypt(plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      scheme: this.scheme,
      data: Buffer.concat([iv, tag, ciphertext]).toString('base64')
    };
  }

  decrypt(envelope) {
    if (!envelope || envelope.scheme !== this.scheme) throw new Error('未知的测试密文格式。');
    const blob = Buffer.from(String(envelope.data), 'base64');
    const iv = blob.subarray(0, 12);
    const tag = blob.subarray(12, 28);
    const ciphertext = blob.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }
}

module.exports = { ElectronSecretBox, FakeSecretBox };
