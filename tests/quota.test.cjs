'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_QUOTA_TIMEOUT_MS,
  asAmount,
  money,
  buildQuotaUrl,
  inferCurrency,
  parseQuota,
  queryQuota
} = require('../src/core/quota.cjs');

function reply(status, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return async () => ({ ok: status >= 200 && status < 300, status, text: async () => text });
}

test('buildQuotaUrl uses documented paths and never carries query/hash', () => {
  assert.equal(buildQuotaUrl('deepseek', 'https://api.deepseek.com/v1'), 'https://api.deepseek.com/user/balance');
  assert.equal(buildQuotaUrl('moonshot', 'https://api.moonshot.cn/v1'), 'https://api.moonshot.cn/v1/users/me/balance');
  assert.equal(buildQuotaUrl('siliconflow', 'https://api.siliconflow.cn/v1'), 'https://api.siliconflow.cn/v1/user/info');
  assert.equal(buildQuotaUrl('openrouter', 'https://openrouter.ai/api/v1'), 'https://openrouter.ai/api/v1/credits');
  assert.equal(buildQuotaUrl('custom', 'https://example.com/v1'), null);
  assert.equal(inferCurrency('moonshot', 'https://api.moonshot.cn/v1'), 'CNY');
  assert.equal(inferCurrency('siliconflow', 'https://api.siliconflow.com/v1'), 'USD');
  assert.equal(inferCurrency('siliconflow', 'https://api.siliconflow.cn/v1'), 'CNY');
  assert.equal(inferCurrency('deepseek', 'https://api.deepseek.com'), null);
  assert.equal(DEFAULT_QUOTA_TIMEOUT_MS, 10000);
});

test('asAmount and money preserve provider strings and do not invent values', () => {
  assert.equal(asAmount(null), null);
  assert.equal(asAmount(undefined), null);
  assert.equal(asAmount(12.5), '12.5');
  assert.equal(asAmount(' 12.500 '), '12.500');
  assert.equal(asAmount('  '), null);
  assert.equal(money('12.50', 'CNY'), 'CNY 12.50');
  assert.equal(money(null, 'CNY'), '—');
});

test('DeepSeek balance parser reads every documented field and flags', () => {
  const parsed = parseQuota('deepseek', {
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' },
      { currency: 'USD', total_balance: '0.50', granted_balance: '0.00', topped_up_balance: '0.50' }
    ]
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary, 'CNY 12.34 · USD 0.50');
  assert.equal(parsed.items.length, 6);
  assert.deepEqual(parsed.items[0], { label: 'CNY 总余额（含赠金）', value: '12.34' });
  assert.deepEqual(parsed.items[1], { label: 'CNY 未过期赠金', value: '2.00' });
  assert.deepEqual(parsed.items[2], { label: 'CNY 充值余额', value: '10.34' });
  assert.deepEqual(parsed.rawFlags, { isAvailable: true });

  const empty = parseQuota('deepseek', { is_available: false, balance_infos: [] });
  assert.equal(empty.ok, true);
  assert.equal(empty.summary, '未返回余额条目');
  assert.match(empty.note, /不可用于 API 调用/);

  const bad = parseQuota('deepseek', { is_available: true });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /字段与文档不一致/);
});

test('Moonshot balance parser handles available/voucher/cash and zero notes', () => {
  const parsed = parseQuota('moonshot', {
    status: true,
    data: { available_balance: '9.90', voucher_balance: '4.00', cash_balance: '5.90' }
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary, 'CNY 9.90');
  assert.deepEqual(parsed.items.map((item) => item.value), ['9.90', '4.00', '5.90']);
  assert.equal(parsed.note, '');

  const zero = parseQuota('moonshot', { data: { available_balance: '0.00', voucher_balance: 0, cash_balance: 0 } });
  assert.equal(zero.ok, true);
  assert.match(zero.note, /无法调用/);
  assert.equal(parseQuota('moonshot', { status: false, data: {} }).ok, false);
  assert.equal(parseQuota('moonshot', { data: {} }).ok, false);
});

test('SiliconFlow parser understands code/status and currency by domain', () => {
  const cn = parseQuota('siliconflow', {
    code: 20000,
    status: true,
    data: { totalBalance: '10.00', balance: '8.00', chargeBalance: '2.00', status: 'normal' }
  }, 'https://api.siliconflow.cn/v1');
  assert.equal(cn.ok, true);
  assert.equal(cn.summary, 'CNY 10.00');
  assert.equal(cn.items.length, 3);
  assert.equal(cn.items[0].label, '总余额（totalBalance）');
  assert.equal(cn.note, '');

  const com = parseQuota('siliconflow', {
    code: 0,
    status: true,
    data: { totalBalance: '1.00', balance: '1.00', chargeBalance: '0', status: 'frozen' }
  }, 'https://api.siliconflow.com/v1');
  assert.equal(com.ok, true);
  assert.equal(com.summary, 'USD 1.00');
  assert.match(com.note, /账户状态：frozen/);

  assert.equal(parseQuota('siliconflow', { code: 40001, message: 'no permission' }, 'https://api.siliconflow.cn/v1').ok, false);
  assert.equal(parseQuota('siliconflow', { code: 20000, data: {} }, 'https://api.siliconflow.cn/v1').ok, false);
});

test('OpenRouter parser computes only from total credits minus usage', () => {
  const parsed = parseQuota('openrouter', { data: { total_credits: '20.0000000000', total_usage: '5.1234567890' } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary, 'USD 14.876543');
  assert.equal(parsed.items.length, 3);
  assert.match(parsed.note, /不代表赠送额度/);
  assert.equal(parseQuota('openrouter', { data: { total_credits: 'not-a-number', total_usage: '1' } }).ok, false);
  assert.equal(parseQuota('openrouter', { data: { total_credits: '1' } }).ok, false);
  assert.equal(parseQuota('nope', {}).supported, false);
});

test('queryQuota performs a GET with bearer auth and merges HTTP metadata', async () => {
  let captured;
  const result = await queryQuota({
    providerId: 'deepseek',
    apiKey: 'sk-quota-test-12345678',
    baseUrl: 'https://api.deepseek.com/v1',
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return reply(200, {
        is_available: true,
        balance_infos: [{ currency: 'CNY', total_balance: '3.50', granted_balance: '1.00', topped_up_balance: '2.50' }]
      })();
    }
  });
  assert.equal(captured.url, 'https://api.deepseek.com/user/balance');
  assert.equal(captured.options.method, 'GET');
  assert.equal(captured.options.headers.Authorization, 'Bearer sk-quota-test-12345678');
  assert.equal(result.ok, true);
  assert.equal(result.httpStatus, 200);
  assert.equal(result.summary, 'CNY 3.50');
});

test('queryQuota rejects unsupported providers without network and redacts failures', async () => {
  let called = false;
  const unsupported = await queryQuota({
    providerId: 'custom',
    apiKey: 'sk-quota-test-12345678',
    baseUrl: 'https://example.com/v1',
    fetchImpl: async () => {
      called = true;
      return reply(200, {})();
    }
  });
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.ok, false);
  assert.equal(called, false);

  const secret = 'sk-quota-secret-12345678';
  const unauthorized = await queryQuota({
    providerId: 'deepseek',
    apiKey: secret,
    baseUrl: 'https://api.deepseek.com/v1',
    fetchImpl: reply(401, { error: { message: `bad key ${secret}` } })
  });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.httpStatus, 401);
  assert.match(unauthorized.message, /API Key 无效/);
  assert.equal(unauthorized.message.includes(secret), false);

  const invalidJson = await queryQuota({
    providerId: 'deepseek',
    apiKey: 'sk-quota-test-12345678',
    baseUrl: 'https://api.deepseek.com/v1',
    fetchImpl: reply(200, 'not-json')
  });
  assert.equal(invalidJson.ok, false);
  assert.match(invalidJson.message, /无法解析/);

  const network = await queryQuota({
    providerId: 'deepseek',
    apiKey: 'sk-quota-test-12345678',
    baseUrl: 'https://api.deepseek.com/v1',
    fetchImpl: async () => {
      throw Object.assign(new Error('failed'), { cause: { code: 'ENOTFOUND' } });
    }
  });
  assert.equal(network.ok, false);
  assert.match(network.message, /无法解析服务地址/);
});
