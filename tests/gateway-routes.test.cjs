'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore } = require('../src/core/vault.cjs');
const { UsageStore, sanitizeAttempts } = require('../src/core/usage.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');
const {
  GatewayServer,
  applyRouteMinOutputTokens,
  contentHasVisibleAnswer,
  createStreamProbe,
  emptyCompletionReason,
  feedStreamProbe,
  inspectChatChunk
} = require('../src/core/gateway.cjs');

const PRIMARY_SECRET = 'sk-primary-route-12345678';
const BACKUP_SECRET = 'sk-backup-route-12345678';

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function success(model) {
  return jsonResponse(200, {
    id: `chatcmpl-${model}`,
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: `${model} ok` }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
  });
}

async function setup(t, fetchImpl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-route-gateway-'));
  const vault = new VaultStore({
    filePath: path.join(dir, 'vault.json'),
    secretBox: new FakeSecretBox()
  }).load();
  const usage = new UsageStore({ filePath: path.join(dir, 'usage.json') }).load();
  const clock = { value: 1000 };
  const gateway = new GatewayServer({
    vault,
    usage,
    fetchImpl,
    now: () => clock.value++
  });
  await gateway.start(0);
  t.after(async () => {
    await gateway.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const primary = vault.addKey({
    providerId: 'custom',
    label: 'Route primary',
    baseUrl: 'https://route-primary.test/v1',
    apiKey: PRIMARY_SECRET,
    models: ['model-one']
  });
  const backup = vault.addKey({
    providerId: 'custom',
    label: 'Route backup',
    baseUrl: 'https://route-backup.test/v1',
    apiKey: BACKUP_SECRET,
    models: ['model-two']
  });
  const route = vault.addRoute({
    name: 'daily',
    steps: [
      { keyId: primary.id, model: 'model-one' },
      { keyId: backup.id, model: 'model-two' }
    ]
  });
  const apiKey = vault.getGatewayToken();
  const base = `http://127.0.0.1:${gateway.port}`;
  return { dir, vault, usage, clock, gateway, primary, backup, route, apiKey, base };
}

async function request(base, pathname, { tokenValue = null, method = 'GET', body } = {}) {
  const headers = {};
  if (tokenValue) headers.Authorization = `Bearer ${tokenValue}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function chat(f, body) {
  return request(f.base, '/v1/chat/completions', {
    tokenValue: f.apiKey,
    method: 'POST',
    body: { messages: [{ role: 'user', content: 'hi' }], ...body }
  });
}

test('combo route fails over on 429, rewrites the upstream model, records attempts, and cools the failed candidate', async (t) => {
  const seen = [];
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push({ url, auth: options.headers.Authorization, body: forwarded });
    if (forwarded.model === 'model-one') {
      return jsonResponse(429, { error: { message: 'primary rate limited' } });
    }
    return success('model-two');
  });

  // A direct model still has exactly the old first-match behavior, even while
  // a route exists that contains the same key/model pair.
  const direct = await chat(f, { model: 'model-one' });
  assert.equal(direct.status, 429);
  assert.equal(seen.length, 1);
  const directCall = f.usage.listCalls()[0];
  assert.equal(directCall.routeName, null);
  assert.deepEqual(directCall.attempts, []);

  const response = await chat(f, {
    model: 'combo:DAILY',
    temperature: 0.3
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.choices[0].message.content, 'model-two ok');
  assert.equal(seen.length, 3);
  assert.equal(seen[1].url, 'https://route-primary.test/v1/chat/completions');
  assert.equal(seen[1].auth, `Bearer ${PRIMARY_SECRET}`);
  assert.equal(seen[1].body.model, 'model-one');
  assert.equal(seen[1].body.temperature, 0.3);
  assert.equal(seen[2].url, 'https://route-backup.test/v1/chat/completions');
  assert.equal(seen[2].auth, `Bearer ${BACKUP_SECRET}`);
  assert.equal(seen[2].body.model, 'model-two');
  assert.equal(seen[2].body.temperature, 0.3);

  let calls = f.usage.listCalls();
  let routed = calls.find((call) => call.routeName === 'daily');
  assert.ok(routed);
  assert.equal(routed.ok, true);
  assert.equal(routed.model, 'combo:daily');
  assert.equal(routed.keyId, f.backup.id);
  assert.equal(routed.attempts.length, 2);
  assert.equal(routed.attempts[0].model, 'model-one');
  assert.equal(routed.attempts[0].ok, false);
  assert.equal(routed.attempts[0].httpStatus, 429);
  assert.match(routed.attempts[0].error, /primary rate limited/);
  assert.equal(routed.attempts[1].model, 'model-two');
  assert.equal(routed.attempts[1].ok, true);
  assert.equal(routed.attempts[1].httpStatus, 200);
  assert.equal(JSON.stringify(calls).includes(PRIMARY_SECRET), false);
  assert.equal(JSON.stringify(calls).includes(BACKUP_SECRET), false);

  const models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.ok(models.data.some((item) => item.id === 'combo:daily'));

  // The failed primary is cooling down, so the next route request starts with
  // the healthy backup (and uses only it).
  const afterFailover = await chat(f, { model: 'combo:daily' });
  assert.equal(afterFailover.status, 200);
  assert.equal(seen.length, 4);
  assert.equal(seen[3].body.model, 'model-two');
  calls = f.usage.listCalls();
  routed = calls.find((call) => call.routeName === 'daily' && call.attempts.length === 1);
  assert.ok(routed);
  assert.equal(routed.ok, true);
  assert.equal(routed.attempts[0].model, 'model-two');

  // After the 30 second cooldown the configured priority order is retried.
  f.clock.value += 30001;
  const afterExpiry = await chat(f, { model: 'combo:daily' });
  assert.equal(afterExpiry.status, 200);
  assert.equal(seen.length, 6);
  assert.equal(seen[4].body.model, 'model-one');
  assert.equal(seen[5].body.model, 'model-two');
  const summary = f.usage.summary();
  assert.equal(summary.routeCalls, 3);
  assert.equal(summary.recoveredCalls, 2);
  assert.equal(summary.okCalls, 3);
  assert.equal(summary.failedCalls, 1);
});

test('400 does not fail over; 200 error payload and network failures do', async (t) => {
  let mode = 'bad-request';
  const modelsSeen = [];
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    modelsSeen.push(forwarded.model);
    if (mode === 'bad-request') {
      return jsonResponse(400, { error: { message: 'bad temperature value' } });
    }
    if (forwarded.model === 'model-one') {
      if (mode === 'payload-error') {
        return jsonResponse(200, { error: { message: 'quota exhausted on primary' } });
      }
      if (mode === 'network-error') throw new TypeError('fetch failed');
    }
    return success('model-two');
  });

  const bad = await chat(f, { model: 'combo:daily' });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /bad temperature value/);
  assert.deepEqual(modelsSeen, ['model-one']);
  let routed = f.usage.listCalls()[0];
  assert.equal(routed.ok, false);
  assert.equal(routed.attempts.length, 1);

  mode = 'payload-error';
  const recoveredFromPayload = await chat(f, { model: 'combo:daily' });
  assert.equal(recoveredFromPayload.status, 200);
  assert.deepEqual(modelsSeen.slice(-2), ['model-one', 'model-two']);
  routed = f.usage.listCalls()[0];
  assert.equal(routed.ok, true);
  assert.equal(routed.attempts[0].httpStatus, 200);
  assert.equal(routed.attempts[0].ok, false);
  assert.match(routed.attempts[0].error, /quota exhausted/);
  assert.equal(routed.attempts[1].ok, true);

  // Let the failed primary's cooldown expire so the original priority order is
  // restored; a transport failure on it must still reach the healthy backup.
  f.clock.value += 30001;
  mode = 'network-error';
  const networkRecovered = await chat(f, { model: 'combo:daily' });
  assert.equal(networkRecovered.status, 200);
  routed = f.usage.listCalls()[0];
  assert.equal(routed.ok, true);
  assert.equal(routed.attempts.length, 2);
  assert.equal(routed.attempts[0].ok, false);
  assert.equal(routed.attempts[0].httpStatus, null);
  assert.ok(routed.attempts[0].error);
  assert.equal(routed.attempts[1].model, 'model-two');
  assert.equal(routed.attempts[1].ok, true);
});

test('all candidates failing returns the final HTTP failure and preserves the attempt trail', async (t) => {
  const f = await setup(t, async (url, options) => {
    const model = JSON.parse(options.body).model;
    if (model === 'model-one') {
      return jsonResponse(429, { error: { message: 'primary rate limited' } });
    }
    return jsonResponse(503, { error: { message: 'backup unavailable' } });
  });
  const response = await chat(f, { model: 'combo:daily' });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /backup unavailable/);
  const calls = f.usage.listCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ok, false);
  assert.equal(calls[0].httpStatus, 503);
  assert.deepEqual(calls[0].attempts.map((item) => item.httpStatus), [429, 503]);
  assert.equal(calls[0].attempts.every((item) => item.ok === false), true);
  assert.equal(f.usage.summary().recoveredCalls, 0);
});

test('network failure on primary falls over to a healthy backup', async (t) => {
  const f = await setup(t, async (url, options) => {
    const model = JSON.parse(options.body).model;
    if (model === 'model-one') throw new TypeError('fetch failed');
    return success('model-two');
  });
  const response = await chat(f, { model: 'combo:daily' });
  assert.equal(response.status, 200);
  const call = f.usage.listCalls()[0];
  assert.equal(call.ok, true);
  assert.equal(call.attempts.length, 2);
  assert.equal(call.attempts[0].ok, false);
  assert.equal(call.attempts[0].httpStatus, null);
  assert.match(call.attempts[0].error, /无法建立到上游的连接/);
  assert.equal(call.attempts[1].ok, true);
});

test('disabled routes and routes without usable candidates are rejected with structured errors', async (t) => {
  let fetches = 0;
  const f = await setup(t, async () => {
    fetches += 1;
    return success('model-two');
  });

  f.vault.setRouteEnabled(f.route.id, false);
  let response = await chat(f, { model: 'combo:daily' });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'route_disabled');
  assert.equal(fetches, 0);
  let models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.some((item) => item.id === 'combo:daily'), false);

  f.vault.setRouteEnabled(f.route.id, true);
  f.vault.setKeyEnabled(f.primary.id, false);
  f.vault.setKeyEnabled(f.backup.id, false);
  response = await chat(f, { model: 'combo:daily' });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'route_no_candidates');
  assert.equal(fetches, 0);
  models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.some((item) => item.id === 'combo:daily'), false);
});

test('auto follows the selected default route and reports honest configuration errors', async (t) => {
  const seen = [];
  let failPrimary = true;
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push(forwarded.model);
    if (forwarded.model === 'model-one' && failPrimary) {
      return jsonResponse(429, { error: { message: 'primary rate limited' } });
    }
    return success(forwarded.model);
  });

  let models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.some((item) => item.id === 'auto'), false);
  let response = await chat(f, { model: 'auto' });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'default_route_not_set');
  assert.equal(seen.length, 0);

  f.vault.setDefaultRouteId(f.route.id);
  models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.filter((item) => item.id === 'auto').length, 1);
  assert.equal(models.data.find((item) => item.id === 'auto').owned_by, 'tokendeck-route');
  assert.ok(models.data.some((item) => item.id === 'combo:daily'));

  response = await chat(f, { model: 'AUTO' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, 'model-two ok');
  assert.deepEqual(seen, ['model-one', 'model-two']);
  let routed = f.usage.listCalls()[0];
  assert.equal(routed.model, 'auto');
  assert.equal(routed.routeName, 'daily');
  assert.equal(routed.ok, true);
  assert.equal(routed.attempts.length, 2);
  assert.equal(routed.attempts[0].httpStatus, 429);
  assert.equal(routed.attempts[1].model, 'model-two');

  f.vault.setRouteEnabled(f.route.id, false);
  models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.some((item) => item.id === 'auto'), false);
  response = await chat(f, { model: 'auto' });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'route_disabled');
  assert.equal(seen.length, 2);

  f.vault.setRouteEnabled(f.route.id, true);
  f.vault.setKeyEnabled(f.primary.id, false);
  f.vault.setKeyEnabled(f.backup.id, false);
  response = await chat(f, { model: 'auto' });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'route_no_candidates');
  assert.equal(seen.length, 2);

  f.vault.setKeyEnabled(f.backup.id, true);
  const later = f.vault.addRoute({ name: 'later', steps: [{ keyId: f.backup.id, model: 'model-two' }] });
  f.vault.setDefaultRouteId(later.id);
  models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.ok(models.data.some((item) => item.id === 'auto'));
  failPrimary = false;
  response = await chat(f, { model: 'auto' });
  assert.equal(response.status, 200);
  assert.equal(seen.at(-1), 'model-two');
  routed = f.usage.listCalls()[0];
  assert.equal(routed.routeName, 'later');
  assert.equal(routed.attempts.length, 1);
  assert.equal(routed.model, 'auto');

  f.vault.setDefaultRouteId(null);
  models = await (await request(f.base, '/v1/models', { tokenValue: f.apiKey })).json();
  assert.equal(models.data.some((item) => item.id === 'auto'), false);
  response = await chat(f, { model: 'auto' });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'default_route_not_set');
});

test('streaming: role-only and error events are buffered, then the backup stream is committed', async (t) => {
  const encoder = new TextEncoder();
  const backupChunks = [
    'data: {"id":"chatcmpl-b","choices":[{"delta":{"role":"assistant"}}]}\n\n',
    'data: {"id":"chatcmpl-b","choices":[{"delta":{"content":"from backup"}}]}\n\n',
    'data: {"id":"chatcmpl-b","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}\n\n',
    'data: [DONE]\n\n'
  ];
  const seenModels = [];
  const f = await setup(t, async (url, options) => {
    const model = JSON.parse(options.body).model;
    seenModels.push(model);
    if (model === 'model-one') {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'));
            controller.enqueue(encoder.encode('data: {"error":{"message":"primary overloaded before output"}}\n\n'));
            controller.close();
          }
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          // Split one event across chunks to exercise buffering and CRLF.
          const whole = backupChunks.join('');
          controller.enqueue(encoder.encode(whole.slice(0, 27)));
          controller.enqueue(encoder.encode(whole.slice(27, 61)));
          controller.enqueue(encoder.encode(whole.slice(61)));
          controller.close();
        }
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } }
    );
  });

  const response = await chat(f, { model: 'combo:daily', stream: true });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const text = await response.text();
  assert.equal(text, backupChunks.join(''));
  assert.equal(text.includes('primary overloaded'), false);
  assert.deepEqual(seenModels, ['model-one', 'model-two']);
  const call = f.usage.listCalls()[0];
  assert.equal(call.ok, true);
  assert.equal(call.stream, true);
  assert.equal(call.routeName, 'daily');
  assert.equal(call.totalTokens, 8);
  assert.equal(call.promptTokens, 5);
  assert.equal(call.completionTokens, 3);
  assert.equal(call.attempts.length, 2);
  assert.equal(call.attempts[0].ok, false);
  assert.match(call.attempts[0].error, /primary overloaded/);
  assert.equal(call.attempts[1].ok, true);
  assert.equal(call.attempts[1].httpStatus, 200);
});

test('streaming: once content was committed, an error event is relayed but no other candidate is called', async (t) => {
  const encoder = new TextEncoder();
  const seenModels = [];
  const primaryErrorChunk = 'data: {"error":{"message":"stream failed after output"}}\n\n';
  const f = await setup(t, async (url, options) => {
    const model = JSON.parse(options.body).model;
    seenModels.push(model);
    if (model === 'model-one') {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
            controller.enqueue(encoder.encode(primaryErrorChunk));
            controller.close();
          }
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } }
      );
    }
    return new Response(encoder.encode('data: {"choices":[{"delta":{"content":"should not appear"}}]}\n\n'), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  });

  const response = await chat(f, { model: 'combo:daily', stream: true });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /partial/);
  assert.match(text, /stream failed after output/);
  assert.equal(text.includes('should not appear'), false);
  assert.deepEqual(seenModels, ['model-one']);
  const call = f.usage.listCalls()[0];
  assert.equal(call.ok, false);
  assert.equal(call.attempts.length, 1);
  assert.equal(call.attempts[0].ok, false);
  assert.match(call.error, /stream failed after output/);
  assert.equal(f.usage.summary().recoveredCalls, 0);
});

test('stream probe distinguishes role/usage-only chunks from output and error events', () => {
  const state = createStreamProbe();
  let signals = feedStreamProbe(state, 'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n');
  assert.deepEqual(signals, []);
  signals = feedStreamProbe(state, 'data: {"choices":[],"usage":{"total_tokens":2}}\n\n');
  assert.deepEqual(signals, []);
  assert.deepEqual(inspectChatChunk({ choices: [{ delta: { content: '' } }] }), null);
  assert.equal(inspectChatChunk({ choices: [{ delta: { tool_calls: [{ id: 'x' }] } }] }).type, 'commit');
  assert.equal(inspectChatChunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }).type, 'commit');

  // CRLF-delimited event split across calls still produces its signal once.
  signals = feedStreamProbe(state, 'data: {"choices":[{"delta":{"content":"he');
  assert.deepEqual(signals, []);
  signals = feedStreamProbe(state, 'llo"}}]}\r\n\r\n');
  assert.deepEqual(signals, [{ type: 'commit' }]);
  signals = feedStreamProbe(state, 'event: error\ndata: {"error":{"message":"bad event"}}\n\n');
  assert.deepEqual(signals, [{ type: 'error', message: 'bad event' }]);
  signals = feedStreamProbe(state, 'data: {"choices":[{"delta":{"content":"tail"}}]}\n\n', { final: true });
  assert.deepEqual(signals, [{ type: 'commit' }]);
});

test('attempt metadata sanitizer removes unknown fields and caps the trail', () => {
  const result = sanitizeAttempts([
    {
      keyId: 'k1',
      keyLabel: 'Key',
      model: 'm',
      ok: false,
      httpStatus: 429,
      durationMs: 12.6,
      error: 'limited',
      secret: 'must-not-be-copied',
      apiKey: 'must-not-be-copied'
    }
  ]);
  assert.deepEqual(result, [
    {
      keyId: 'k1',
      keyLabel: 'Key',
      providerId: null,
      model: 'm',
      ok: false,
      httpStatus: 429,
      durationMs: 13,
      upstreamMs: null,
      compressionMs: null,
      error: 'limited',
      compressed: false,
      contextBeforeChars: null,
      contextAfterChars: null
    }
  ]);
});

function longContextFixture() {
  const messages = [{ role: 'system', content: 'SYSTEM_KEEP: answer briefly.' }];
  for (let index = 0; index < 5; index += 1) {
    messages.push({ role: 'user', content: `OLD_USER_${index} ` + 'a'.repeat(700) });
    messages.push({ role: 'assistant', content: `OLD_ASSISTANT_${index} ` + 'b'.repeat(700) });
  }
  messages.push({ role: 'user', content: 'RECENT_KEEP: sixty-eight meters. ' + 'c'.repeat(200) });
  return messages;
}

test('failover compresses older context once and sends the recent turns verbatim', async (t) => {
  const seen = [];
  const history = longContextFixture();
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push({ url, forwarded });
    return forwarded.model === 'model-one'
      ? jsonResponse(429, { error: { message: 'busy' } })
      : success('model-two');
  });
  assert.equal(f.route.compressOnFailover, true);

  const response = await chat(f, { model: 'combo:daily', messages: history });
  assert.equal(response.status, 200);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0].forwarded.messages, history);
  assert.equal(JSON.stringify(seen[0].forwarded.messages).length > 7000, true);

  const second = seen[1].forwarded.messages;
  assert.equal(second[0].role, 'system');
  assert.equal(second[0].content, 'SYSTEM_KEEP: answer briefly.');
  const digest = second.find((message) => message.role === 'system' && message.content.startsWith('【TokenDeck 本地上下文摘录】'));
  assert.ok(digest);
  assert.equal(second.at(-1).content, history.at(-1).content);
  assert.equal(JSON.stringify(second).includes(history[1].content), false);
  assert.equal(JSON.stringify(second).length < JSON.stringify(history).length, true);
  assert.equal(history.length, 12);
  assert.equal(JSON.stringify(history).includes('OLD_USER_4'), true);

  const recorded = f.usage.listCalls().find((call) => call.routeName === 'daily');
  assert.equal(recorded.attempts.length, 2);
  assert.equal(recorded.attempts[0].compressed, false);
  assert.equal(recorded.attempts[0].contextBeforeChars, null);
  assert.equal(recorded.attempts[1].compressed, true);
  assert.ok(recorded.attempts[1].contextBeforeChars > recorded.attempts[1].contextAfterChars);
});

test('route setting can disable context compression for failover', async (t) => {
  const seen = [];
  const history = longContextFixture();
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push(forwarded);
    return forwarded.model === 'model-one'
      ? jsonResponse(503, { error: { message: 'unavailable' } })
      : success('model-two');
  });
  f.vault.updateRoute(f.route.id, { compressOnFailover: false });
  const response = await chat(f, { model: 'combo:daily', messages: history });
  assert.equal(response.status, 200);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].messages, history);
  const recorded = f.usage.listCalls().find((call) => call.routeName === 'daily');
  assert.equal(recorded.attempts.every((attempt) => attempt.compressed === false), true);
});

test('a context-length 400 fails over with a compressed request instead of stopping', async (t) => {
  const seen = [];
  const history = longContextFixture();
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push(forwarded);
    if (forwarded.model === 'model-one') {
      return jsonResponse(400, {
        error: {
          message: "This model's maximum context length is 8192 tokens. Please reduce the length of the messages."
        }
      });
    }
    return success('model-two');
  });

  const response = await chat(f, { model: 'combo:daily', messages: history });
  assert.equal(response.status, 200);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0].messages, history);
  assert.equal(JSON.stringify(seen[1].messages).length < JSON.stringify(history).length, true);
  assert.ok(seen[1].messages.some((message) => message.content.startsWith('【TokenDeck 本地上下文摘录】')));
  const recorded = f.usage.listCalls().find((call) => call.routeName === 'daily');
  assert.equal(recorded.ok, true);
  assert.equal(recorded.attempts.length, 2);
  assert.equal(recorded.attempts[0].httpStatus, 400);
  assert.equal(recorded.attempts[1].compressed, true);
});

test('routed output budget raises tiny or missing limits, but never lowers a sufficient limit', () => {
  const narrow = { max_tokens: 32 };
  const widened = applyRouteMinOutputTokens(narrow, 512);
  assert.deepEqual(widened, { max_tokens: 512 });
  assert.equal(narrow.max_tokens, 32);

  assert.deepEqual(applyRouteMinOutputTokens({ max_tokens: 1024 }, 512), {
    max_tokens: 1024
  });
  assert.deepEqual(applyRouteMinOutputTokens({}, 512), {
    max_completion_tokens: 512
  });
  assert.deepEqual(
    applyRouteMinOutputTokens({ max_completion_tokens: 64, max_tokens: 32 }, 512),
    { max_completion_tokens: 512, max_tokens: 512 }
  );
  const unchanged = { max_tokens: 32 };
  assert.equal(applyRouteMinOutputTokens(unchanged, 0), unchanged);
});

test('empty completion detection ignores hidden reasoning and accepts text or tool calls', () => {
  const emptyReason = emptyCompletionReason({
    choices: [
      {
        message: { role: 'assistant', content: '', reasoning_content: 'hidden reasoning only' },
        finish_reason: 'length'
      }
    ]
  });
  assert.match(emptyReason, /空回答/);
  assert.match(emptyReason, /finish_reason=length/);
  assert.match(emptyCompletionReason({ choices: [{ message: { content: '   ' } }] }), /空回答/);
  assert.match(emptyCompletionReason(null), /无法解析/);
  assert.match(emptyCompletionReason({ choices: [] }), /空回答/);

  assert.equal(
    emptyCompletionReason({
      choices: [{ message: { role: 'assistant', content: 'visible answer' }, finish_reason: 'stop' }]
    }),
    null
  );
  assert.equal(
    emptyCompletionReason({
      choices: [{ message: { content: [{ type: 'text', text: 'visible part' }] } }]
    }),
    null
  );
  assert.equal(
    emptyCompletionReason({
      choices: [{ message: { content: null, tool_calls: [{ id: 'call-1', type: 'function' }] } }]
    }),
    null
  );
  assert.equal(contentHasVisibleAnswer([{ type: 'image_url', image_url: { url: 'x' } }]), true);
  assert.equal(contentHasVisibleAnswer([]), false);
});

test('a reasoning-only 200 fails over with the 512 output floor, records timing, and can clear cooldown', async (t) => {
  const seen = [];
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push(forwarded);
    if (forwarded.model === 'model-one') {
      return jsonResponse(200, {
        id: 'chatcmpl-empty',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: '', reasoning_content: 'spent all tokens thinking' },
            finish_reason: 'length'
          }
        ],
        usage: { prompt_tokens: 4, completion_tokens: 32, total_tokens: 36 }
      });
    }
    return success('model-two');
  });

  const response = await chat(f, { model: 'combo:daily', max_tokens: 32 });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, 'model-two ok');
  assert.equal(seen.length, 2);
  assert.equal(seen[0].max_tokens, 512);
  assert.equal('max_completion_tokens' in seen[0], false);
  assert.equal(seen[1].max_tokens, 512);
  assert.equal('max_completion_tokens' in seen[1], false);

  let calls = f.usage.listCalls();
  const recorded = calls.find((call) => call.routeName === 'daily');
  assert.equal(recorded.ok, true);
  assert.equal(recorded.attempts.length, 2);
  assert.equal(recorded.attempts[0].ok, false);
  assert.equal(recorded.attempts[0].httpStatus, 200);
  assert.match(recorded.attempts[0].error, /空回答/);
  assert.match(recorded.attempts[0].error, /finish_reason=length/);
  assert.equal(recorded.attempts[1].ok, true);
  for (const field of ['durationMs', 'upstreamMs', 'compressionMs', 'overheadMs']) {
    assert.equal(Number.isInteger(recorded[field]), true, `top-level ${field}`);
    assert.ok(recorded[field] >= 0);
  }
  assert.ok(recorded.upstreamMs <= recorded.durationMs);
  for (const attempt of recorded.attempts) {
    assert.equal(Number.isInteger(attempt.upstreamMs), true);
    assert.equal(Number.isInteger(attempt.compressionMs), true);
    assert.ok(attempt.upstreamMs >= 0);
  }

  let cooldowns = f.gateway.cooldownSnapshot();
  assert.equal(cooldowns.length, 1);
  assert.equal(cooldowns[0].keyId, f.primary.id);
  assert.equal(cooldowns[0].model, 'model-one');
  assert.equal(cooldowns[0].httpStatus, 200);
  assert.match(cooldowns[0].reason, /finish_reason=length/);
  assert.ok(cooldowns[0].remainingMs > 0);

  assert.equal(f.gateway.clearCooldown(f.primary.id, 'model-one'), true);
  cooldowns = f.gateway.cooldownSnapshot();
  assert.equal(cooldowns.length, 0);
  const afterClear = await chat(f, { model: 'combo:daily' });
  assert.equal(afterClear.status, 200);
  assert.equal(seen[2].model, 'model-one');
  assert.equal(seen[3].model, 'model-two');
  calls = f.usage.listCalls();
  assert.equal(calls.filter((call) => call.routeName === 'daily').length, 2);
});

test('all empty non-streaming candidates return a structured empty_response failure', async (t) => {
  const f = await setup(t, async () =>
    jsonResponse(200, {
      id: 'chatcmpl-empty',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '', reasoning_content: 'only thinking' },
          finish_reason: 'length'
        }
      ],
      usage: { prompt_tokens: 4, completion_tokens: 64, total_tokens: 68 }
    })
  );

  const response = await chat(f, { model: 'combo:daily' });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error.type, 'gateway_error');
  assert.equal(body.error.code, 'empty_response');
  assert.match(body.error.message, /候选均返回了空回答/);
  assert.match(body.error.message, /最低输出预算/);
  const recorded = f.usage.listCalls()[0];
  assert.equal(recorded.ok, false);
  assert.match(recorded.error, /空回答/);
  assert.equal(recorded.attempts.length, 2);
  assert.equal(recorded.attempts.every((attempt) => attempt.ok === false), true);
  assert.equal(recorded.attempts.every((attempt) => attempt.httpStatus === 200), true);
  assert.equal(f.gateway.cooldownSnapshot().length, 2);
});

test('a route can explicitly disable its output floor while empty-answer failover still works', async (t) => {
  const seen = [];
  const f = await setup(t, async (url, options) => {
    const forwarded = JSON.parse(options.body);
    seen.push(forwarded);
    if (forwarded.model === 'model-one') {
      return jsonResponse(200, {
        choices: [{ message: { content: '' }, finish_reason: 'stop' }]
      });
    }
    return success('model-two');
  });
  f.vault.updateRoute(f.route.id, { minOutputTokens: 0 });
  const response = await chat(f, { model: 'combo:daily', max_tokens: 32 });
  assert.equal(response.status, 200);
  assert.equal(seen[0].max_tokens, 32);
  assert.equal(seen[0].max_completion_tokens, undefined);
  assert.equal(seen[1].max_tokens, 32);
});
