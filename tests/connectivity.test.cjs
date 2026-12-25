'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_CHECK_TIMEOUT_MS,
  CHECK_STATUS_LABELS,
  buildChatUrl,
  chooseCheckModel,
  classifyHttpStatus,
  testConnectivity
} = require('../src/core/connectivity.cjs');

function reply(status, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return async () => ({ ok: status >= 200 && status < 300, status, text: async () => text });
}

test('buildChatUrl and chooseCheckModel produce safe defaults', () => {
  assert.equal(buildChatUrl('https://api.example.com/v1/'), 'https://api.example.com/v1/chat/completions');
  assert.equal(buildChatUrl('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1/chat/completions');
  assert.equal(chooseCheckModel({ model: '  m-explicit ', models: ['m1'] }), 'm-explicit');
  assert.equal(chooseCheckModel({ models: ['', 'm1', 'm2'] }), 'm1');
  assert.equal(chooseCheckModel({}), '');
});

test('classifyHttpStatus maps provider failures into stable labels', () => {
  assert.equal(classifyHttpStatus(401), 'invalid_key');
  assert.equal(classifyHttpStatus(403), 'invalid_key');
  assert.equal(classifyHttpStatus(402), 'payment_required');
  assert.equal(classifyHttpStatus(429), 'rate_limited');
  assert.equal(classifyHttpStatus(404), 'model_unavailable');
  assert.equal(classifyHttpStatus(400), 'bad_request');
  assert.equal(classifyHttpStatus(422), 'bad_request');
  assert.equal(classifyHttpStatus(503), 'server');
  assert.equal(classifyHttpStatus(418), 'error');
  for (const key of ['ok', 'invalid_key', 'payment_required', 'rate_limited', 'model_unavailable', 'bad_request', 'server', 'network', 'not_configured', 'error']) {
    assert.ok(CHECK_STATUS_LABELS[key]);
  }
  assert.equal(DEFAULT_CHECK_TIMEOUT_MS, 12000);
});

test('testConnectivity sends a tiny real chat completion and reports success', async () => {
  let captured;
  const fetchImpl = async (url, options) => {
    captured = { url, options };
    return reply(200, {
      id: 'chatcmpl-test',
      choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 }
    })();
  };
  const result = await testConnectivity({
    apiKey: 'Bearrer-invalid'.replace('Bearrer', 'Bearer'), // normalized to Bearer-invalid, still a valid test string
    baseUrl: 'https://api.example.com/v1/',
    models: ['m-first'],
    providerId: 'custom',
    fetchImpl
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.httpStatus, 200);
  assert.equal(result.model, 'm-first');
  assert.equal(result.providerId, 'custom');
  assert.equal(captured.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(captured.options.method, 'POST');
  assert.match(captured.options.headers.Authorization, /^Bearer /);
  const body = JSON.parse(captured.options.body);
  assert.equal(body.model, 'm-first');
  assert.equal(body.stream, false);
  assert.equal(body.max_tokens, 8);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply with the single word OK.' }]);
});

test('testConnectivity refuses to call upstream without a model', async () => {
  let called = false;
  const result = await testConnectivity({
    apiKey: 'sk-valid-key-123456',
    baseUrl: 'https://api.example.com/v1',
    fetchImpl: async () => {
      called = true;
      throw new Error('should not be called');
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'not_configured');
  assert.match(result.detail, /没有登记模型 ID/);
  assert.equal(called, false);
});

test('testConnectivity maps HTTP statuses without echoing the API key', async () => {
  const secret = 'sk-super-secret-12345678';
  const cases = [
    [401, 'invalid_key'],
    [402, 'payment_required'],
    [429, 'rate_limited'],
    [404, 'model_unavailable'],
    [400, 'bad_request'],
    [500, 'server']
  ];
  for (const [status, expected] of cases) {
    const result = await testConnectivity({
      apiKey: secret,
      baseUrl: 'https://api.example.com/v1',
      models: ['m1'],
      fetchImpl: reply(status, { error: { message: `upstream rejected ${secret} with status ${status}` } })
    });
    assert.equal(result.ok, false, `HTTP ${status}`);
    assert.equal(result.status, expected);
    assert.equal(result.httpStatus, status);
    assert.equal(result.detail.includes(secret), false);
    assert.match(result.detail, /\[REDACTED\]/);
  }
});

test('testConnectivity treats malformed or error-shaped 200 responses as failures', async () => {
  const nonJson = await testConnectivity({
    apiKey: 'sk-valid-key-123456',
    baseUrl: 'https://api.example.com/v1',
    models: ['m1'],
    fetchImpl: reply(200, '<html>proxy error</html>')
  });
  assert.equal(nonJson.ok, false);
  assert.equal(nonJson.status, 'error');
  assert.match(nonJson.detail, /非 JSON/);

  const errorShape = await testConnectivity({
    apiKey: 'sk-valid-key-123456',
    baseUrl: 'https://api.example.com/v1',
    models: ['m1'],
    fetchImpl: reply(200, { error: { message: 'model unavailable' } })
  });
  assert.equal(errorShape.ok, false);
  assert.equal(errorShape.status, 'error');
  assert.match(errorShape.detail, /错误对象/);
});

test('testConnectivity reports transport failure and bad input honestly', async () => {
  const network = await testConnectivity({
    apiKey: 'sk-valid-key-123456',
    baseUrl: 'https://api.example.com/v1',
    models: ['m1'],
    fetchImpl: async () => {
      throw Object.assign(new Error('connect failed'), { cause: { code: 'ECONNREFUSED' } });
    }
  });
  assert.equal(network.ok, false);
  assert.equal(network.status, 'network');
  assert.match(network.detail, /连接被拒绝/);

  const badUrl = await testConnectivity({
    apiKey: 'sk-valid-key-123456',
    baseUrl: 'file:///C:/secret.txt',
    models: ['m1']
  });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.status, 'not_configured');
  assert.match(badUrl.detail, /只支持 http/);

  const shortKey = await testConnectivity({
    apiKey: 'short',
    baseUrl: 'https://api.example.com/v1',
    models: ['m1']
  });
  assert.equal(shortKey.ok, false);
  assert.equal(shortKey.status, 'not_configured');
  assert.match(shortKey.detail, /太短/);
});
