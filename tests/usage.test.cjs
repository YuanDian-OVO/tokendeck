'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { UsageStore, MAX_CALL_RECORDS } = require('../src/core/usage.cjs');

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-usage-'));
  const filePath = path.join(dir, 'usage.json');
  let n = 0;
  const store = new UsageStore({
    filePath,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n++)),
    idFactory: () => `call-${n}`
  }).load();
  return {
    dir,
    filePath,
    store,
    reload: () => new UsageStore({ filePath }).load(),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

test('UsageStore records only metadata and computes the dashboard summary', (t) => {
  const f = makeStore();
  t.after(f.cleanup);
  const first = f.store.record({
    keyId: 'k1',
    keyLabel: '主力',
    providerId: 'deepseek',
    model: 'deepseek-chat',
    ok: true,
    httpStatus: 200,
    durationMs: 123.4,
    promptTokens: 10,
    completionTokens: 7,
    totalTokens: 17,
    prompt: 'this must not be persisted',
    reply: 'also not persisted'
  });
  const second = f.store.record({
    keyId: 'k1',
    keyLabel: '主力',
    providerId: 'deepseek',
    model: 'deepseek-chat',
    ok: false,
    httpStatus: 429,
    durationMs: 42,
    error: 'rate limited'
  });
  assert.equal(first.ok, true);
  assert.equal(first.endpoint, 'chat.completions');
  assert.equal(second.ok, false);
  assert.equal('prompt' in second, false);
  assert.equal('reply' in second, false);
  const summary = f.store.summary();
  assert.equal(summary.totalCalls, 2);
  assert.equal(summary.okCalls, 1);
  assert.equal(summary.failedCalls, 1);
  assert.equal(summary.promptTokens, 10);
  assert.equal(summary.completionTokens, 7);
  assert.equal(summary.totalTokens, 17);
  assert.equal(summary.callsWithTokens, 1);
  assert.equal(summary.callsRetained, 2);
  assert.equal(summary.callsLimit, MAX_CALL_RECORDS);
  assert.equal(summary.lastCallAt, second.at);
  const raw = fs.readFileSync(f.filePath, 'utf8');
  assert.equal(raw.includes('this must not be persisted'), false);
  assert.equal(raw.includes('also not persisted'), false);
  assert.deepEqual(f.store.listCalls().map((call) => call.id), [second.id, first.id]);
});

test('UsageStore retains at most 200 newest records', (t) => {
  const f = makeStore();
  t.after(f.cleanup);
  for (let i = 0; i < 205; i += 1) {
    f.store.record({ id: `nope-${i}`, keyLabel: `k${i}`, ok: true, totalTokens: 1, promptTokens: 1, completionTokens: 0 });
  }
  assert.equal(MAX_CALL_RECORDS, 200);
  assert.equal(f.store.listCalls().length, 200);
  assert.equal(f.store.summary().totalCalls, 200);
  assert.equal(f.store.listCalls()[0].keyLabel, 'k204');
  assert.equal(f.store.listCalls().at(-1).keyLabel, 'k5');
  assert.equal(f.reload().listCalls().length, 200);
});

test('UsageStore moves a corrupt file aside and starts empty', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-usage-corrupt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'usage.json');
  fs.writeFileSync(filePath, '{ broken');
  const store = new UsageStore({ filePath }).load();
  assert.deepEqual(store.listCalls(), []);
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith('usage.json.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), '{ broken');
  assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).calls.length, 0);
});

test('UsageStore clear empties history and returns the removed count', (t) => {
  const f = makeStore();
  t.after(f.cleanup);
  f.store.record({ ok: true, totalTokens: 5, promptTokens: 2, completionTokens: 3 });
  f.store.record({ ok: true });
  assert.equal(f.store.clear(), 2);
  assert.equal(f.store.summary().totalCalls, 0);
  assert.deepEqual(f.reload().listCalls(), []);
});
