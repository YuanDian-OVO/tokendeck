'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore } = require('../src/core/vault.cjs');
const { UsageStore } = require('../src/core/usage.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');
const {
  GatewayServer,
  parseBearer,
  tokenMatches,
  extractUsage,
  collectStreamUsage,
  classifyStartError,
  openAiErrorBody
} = require('../src/core/gateway.cjs');

const UPSTREAM_SECRET = 'sk-upstream-secret-12345678';
const token = 'Bearer';

async function setup(t, fetchImpl = async () => new Response('{}')) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-gateway-'));
  const vault = new VaultStore({ filePath: path.join(dir, 'vault.json'), secretBox: new FakeSecretBox() }).load();
  const usage = new UsageStore({ filePath: path.join(dir, 'usage.json') }).load();
  let tick = 0;
  const gateway = new GatewayServer({ vault, usage, fetchImpl, now: () => 1000 + tick++ });
  await gateway.start(0);
  t.after(async () => {
    await gateway.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const apiKey = vault.getGatewayToken();
  const base = `http://127.0.0.1:${gateway.port}`;
  const record = vault.addKey({
    providerId: 'custom',
    label: 'Unit upstream',
    baseUrl: 'https://upstream.test/v1',
    apiKey: UPSTREAM_SECRET,
    models: ['model-one', 'model-two']
  });
  return { dir, vault, usage, gateway, apiKey, base, record };
}

async function request(base, pathname, { tokenValue = null, method = 'GET', body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (tokenValue) finalHeaders.Authorization = `Bearer ${tokenValue}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  return fetch(`${base}${pathname}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
}

test('health is public; /v1/models and chat require the generated gateway token', async (t) => {
  const f = await setup(t);
  const health = await request(f.base, '/health');
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'tokendeck');

  const missing = await request(f.base, '/v1/models');
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).error.code, 'invalid_api_key');

  const wrong = await request(f.base, '/v1/models', { tokenValue: 'td_wrong' });
  assert.equal(wrong.status, 401);

  const models = await request(f.base, '/v1/models', { tokenValue: f.apiKey });
  assert.equal(models.status, 200);
  const list = await models.json();
  assert.equal(list.object, 'list');
  assert.deepEqual(list.data.map((item) => item.id), ['model-one', 'model-two']);
  assert.match(f.apiKey, /^td_[A-Za-z0-9_-]+$/);
});

test('gateway validates methods, JSON shape, model, messages and route', async (t) => {
  const f = await setup(t);
  const postModels = await request(f.base, '/v1/models', { tokenValue: f.apiKey, method: 'POST' });
  assert.equal(postModels.status, 405);
  assert.equal(postModels.headers.get('allow'), 'GET');

  const getChat = await request(f.base, '/v1/chat/completions', { tokenValue: f.apiKey });
  assert.equal(getChat.status, 405);
  assert.equal(getChat.headers.get('allow'), 'POST');

  const badJson = await request(f.base, '/v1/chat/completions', { tokenValue: f.apiKey, method: 'POST', body: '{nope' });
  assert.equal(badJson.status, 400);

  const missingModel = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(missingModel.status, 400);
  assert.match((await missingModel.json()).error.message, /model/);

  const noMessages = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [] }
  });
  assert.equal(noMessages.status, 400);

  const unknownModel = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'nope', messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(unknownModel.status, 404);
  assert.equal((await unknownModel.json()).error.code, 'model_not_found');

  const unknownRoute = await request(f.base, '/v1/embeddings', { tokenValue: f.apiKey });
  assert.equal(unknownRoute.status, 404);
  assert.equal((await unknownRoute.json()).error.code, 'not_found');
});

test('non-streaming chat uses the saved upstream key and records token usage', async (t) => {
  let seen = null;
  const upstreamBody = {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: 'hello!' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
  };
  const f = await setup(t, async (url, options) => {
    seen = { url, options };
    return new Response(JSON.stringify(upstreamBody), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const response = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [{ role: 'user', content: 'say hi' }], temperature: 0.2 }
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.id, 'chatcmpl-test');
  assert.equal(seen.url, 'https://upstream.test/v1/chat/completions');
  assert.equal(seen.options.method, 'POST');
  assert.equal(seen.options.headers.Authorization, `Bearer ${UPSTREAM_SECRET}`);
  const forwarded = JSON.parse(seen.options.body);
  assert.equal(forwarded.model, 'model-one');
  assert.equal(forwarded.messages[0].content, 'say hi');
  assert.equal(forwarded.temperature, 0.2);

  const calls = f.usage.listCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ok, true);
  assert.equal(calls[0].keyId, f.record.id);
  assert.equal(calls[0].model, 'model-one');
  assert.equal(calls[0].stream, false);
  assert.equal(calls[0].httpStatus, 200);
  assert.equal(calls[0].totalTokens, 7);
  assert.equal(calls[0].promptTokens, 5);
  assert.equal(calls[0].completionTokens, 2);
  assert.equal(JSON.stringify(calls).includes(UPSTREAM_SECRET), false);
});

test('disabled keys disappear from /v1/models and cannot receive chat requests', async (t) => {
  const f = await setup(t);
  f.vault.setKeyEnabled(f.record.id, false);
  const models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.deepEqual(models.data, []);
  const chat = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(chat.status, 404);
});

test('a request maps to the first matching key only and never auto-fails over', async (t) => {
  let attempts = 0;
  const f = await setup(t, async () => {
    attempts += 1;
    return new Response(JSON.stringify({ error: { message: 'too many requests' } }), {
      status: 429,
      headers: { 'content-type': 'application/json' }
    });
  });
  f.vault.addKey({
    providerId: 'custom',
    label: 'Second upstream',
    baseUrl: 'https://upstream-two.test/v1',
    apiKey: 'sk-second-upstream-12345678',
    models: ['model-one']
  });
  const response = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(response.status, 429);
  assert.equal(attempts, 1);
  const calls = f.usage.listCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ok, false);
  assert.equal(calls[0].httpStatus, 429);
  assert.match(calls[0].error, /too many requests/);
});

test('streaming chat relays SSE bytes and captures usage from data events', async (t) => {
  const encoder = new TextEncoder();
  const chunks = [
    'data: {"id":"chatcmpl-s","choices":[{"delta":{"content":"hi"}}]}\n\n',
    'data: {"id":"chatcmpl-s","choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4,"total_tokens":7}}\n\n',
    'data: [DONE]\n\n'
  ];
  const f = await setup(t, async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  const response = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-two', stream: true, messages: [{ role: 'user', content: 'stream' }] }
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const text = await response.text();
  assert.equal(text, chunks.join(''));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const calls = f.usage.listCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].stream, true);
  assert.equal(calls[0].ok, true);
  assert.equal(calls[0].totalTokens, 7);
  assert.equal(calls[0].promptTokens, 3);
  assert.equal(calls[0].completionTokens, 4);
});

test('upstream 401 and unreachable upstream are surfaced with honest failures', async (t) => {
  const f = await setup(t, async () => new Response(JSON.stringify({ error: { message: 'invalid upstream key' } }), {
    status: 401,
    headers: { 'content-type': 'application/json' }
  }));
  const unauthorized = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(unauthorized.status, 401);
  assert.match(await unauthorized.text(), /invalid upstream key/);
  assert.equal(f.usage.listCalls()[0].httpStatus, 401);
  assert.equal(f.usage.listCalls()[0].ok, false);

  f.usage.clear();
  f.gateway.fetchImpl = async () => {
    throw Object.assign(new Error('connect failed'), { cause: { code: 'ECONNREFUSED' } });
  };
  const unreachable = await request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { model: 'model-one', messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.equal(unreachable.status, 502);
  const body = await unreachable.json();
  assert.equal(body.error.code, 'upstream_unreachable');
  assert.match(body.error.message, /无法连接上游/);
  assert.equal(f.usage.listCalls()[0].ok, false);
});

test('rotating the gateway token invalidates the old value immediately', async (t) => {
  const f = await setup(t);
  const oldToken = f.apiKey;
  const fresh = f.vault.rotateGatewayToken();
  assert.notEqual(fresh, oldToken);
  assert.equal((await request(f.base, '/v1/models', { tokenValue: oldToken })).status, 401);
  assert.equal((await request(f.base, '/v1/models', { tokenValue: fresh })).status, 200);
});

test('gateway helper functions behave as pure building blocks', () => {
  assert.equal(parseBearer('Bearer abc'), 'abc');
  assert.equal(parseBearer(['bearer xyz']), 'xyz');
  assert.equal(parseBearer('Basic abc'), '');
  assert.equal(tokenMatches('abc', 'abc'), true);
  assert.equal(tokenMatches('abc', 'abd'), false);
  assert.equal(tokenMatches('', ''), false);
  assert.deepEqual(extractUsage({ usage: { prompt_tokens: 2, completion_tokens: 3 } }), {
    promptTokens: 2,
    completionTokens: 3,
    totalTokens: 5
  });
  assert.equal(extractUsage({}), null);
  const state = { buffer: '', usage: null };
  collectStreamUsage(state, 'data: {"usage":{"input_tokens":2,"output_tokens":4}}\n\ndata: [DONE]\n\n');
  assert.deepEqual(state.usage, { promptTokens: 2, completionTokens: 4, totalTokens: 6 });
  assert.match(classifyStartError({ code: 'EADDRINUSE' }, 8787), /已被占用/);
  assert.deepEqual(openAiErrorBody('x', 't', 'c'), { error: { message: 'x', type: 't', code: 'c', param: null } });
});
