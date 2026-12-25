'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  UserError,
  normalizeBaseUrl,
  normalizeApiKey,
  normalizeLabel,
  normalizeModels,
  normalizePort,
  maskKey,
  redactSecret,
  safeSnippet,
  isHttpUrl
} = require('../src/core/security.cjs');

test('normalizeBaseUrl accepts http(s) and strips trailing slashes', () => {
  assert.equal(normalizeBaseUrl('  https://api.example.com/v1///  '), 'https://api.example.com/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:9999/v1'), 'http://127.0.0.1:9999/v1');
  assert.equal(normalizeBaseUrl('https://example.com'), 'https://example.com');
});

test('normalizeBaseUrl rejects unsafe or ambiguous addresses', () => {
  assert.throws(() => normalizeBaseUrl(''), /请填写接口地址/);
  assert.throws(() => normalizeBaseUrl('ftp://example.com'), /只支持 http/);
  assert.throws(() => normalizeBaseUrl('https://user:pass@example.com'), /用户名或密码/);
  assert.throws(() => normalizeBaseUrl('https://example.com/v1?x=1'), /查询参数/);
  assert.throws(() => normalizeBaseUrl('https://example.com/v1#part'), /查询参数或 #/);
  assert.throws(() => normalizeBaseUrl('not a url'), /格式不正确/);
});

test('normalizeApiKey trims, strips Bearer, and validates length and whitespace', () => {
  assert.equal(normalizeApiKey('  Bearer sk-abcdefgh  '), 'sk-abcdefgh');
  assert.equal(normalizeApiKey('sk-12345678'), 'sk-12345678');
  assert.throws(() => normalizeApiKey(''), /请填写 API Key/);
  assert.throws(() => normalizeApiKey('short'), /太短/);
  assert.throws(() => normalizeApiKey('sk-abc defgh'), /不能包含空格/);
  assert.throws(() => normalizeApiKey('x'.repeat(1025)), /过长/);
  assert.equal(normalizeApiKey('x'.repeat(1024)).length, 1024);
});

test('normalizeLabel collapses control characters and enforces a length limit', () => {
  assert.equal(normalizeLabel('  My\u0000 key\tname  ', 'Fallback'), 'My key name');
  assert.equal(normalizeLabel('', 'Fallback'), 'Fallback');
  assert.throws(() => normalizeLabel('', ''), /起个名字/);
  assert.throws(() => normalizeLabel('x'.repeat(61), 'Fallback'), /最多 60/);
});

test('normalizeModels splits both separators, deduplicates, and validates entries', () => {
  assert.deepEqual(normalizeModels('a, b，c\na, d'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(normalizeModels([' a ', '', 'b', 'a']), ['a', 'b']);
  assert.deepEqual(normalizeModels(''), []);
  assert.throws(() => normalizeModels([`bad\u0000model`]), /控制字符/);
  assert.throws(() => normalizeModels(Array.from({ length: 31 }, (_, i) => `m${i}`)), /最多登记 30/);
});

test('normalizePort only accepts integers from 1024 through 65535', () => {
  assert.equal(normalizePort(1024), 1024);
  assert.equal(normalizePort('65535'), 65535);
  for (const value of [0, 1023, 65536, 8787.5, 'abc', null, '', NaN]) {
    assert.throws(() => normalizePort(value), /1024–65535/);
  }
});

test('maskKey, redactSecret and safeSnippet do not leak the full key', () => {
  const key = 'sk-abcdefghijklmnop';
  assert.equal(maskKey(key), '••••••••mnop');
  assert.equal(maskKey('short'), '••••••••');
  const text = `Authorization failed for ${key} and sk-anothersecret123456`;
  const redacted = redactSecret(text, key);
  assert.ok(!redacted.includes(key));
  assert.ok(!redacted.includes('anothersecret123456'));
  assert.match(redacted, /\[REDACTED\]/);
  const snippet = safeSnippet(`error ${key} ${'x'.repeat(400)}`, key, 80);
  assert.equal(snippet.length <= 80, true);
  assert.ok(!snippet.includes(key));
  assert.equal(snippet.endsWith('…'), true);
});

test('isHttpUrl accepts only http(s)', () => {
  assert.equal(isHttpUrl('https://example.com/a'), true);
  assert.equal(isHttpUrl('http://127.0.0.1:8787'), true);
  assert.equal(isHttpUrl('file:///C:/secret.txt'), false);
  assert.equal(isHttpUrl('javascript:alert(1)'), false);
  assert.equal(isHttpUrl('not a url'), false);
});

test('UserError carries the machine-readable code', () => {
  const error = new UserError('bad input', 'invalid_input');
  assert.equal(error.name, 'UserError');
  assert.equal(error.code, 'invalid_input');
});
