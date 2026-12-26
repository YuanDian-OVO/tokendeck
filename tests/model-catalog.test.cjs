'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ModelCatalog,
  parseKiloFreeModels,
  SUPPORTED_CATALOGS
} = require('../src/core/model-catalog.cjs');

function samplePayload() {
  return {
    data: [
      {
        id: 'kilo-auto/free',
        name: 'Kilo Auto Free',
        context_length: 256000,
        top_provider: { max_completion_tokens: 32768 },
        architecture: { input_modalities: ['text', 'image', 'image'] },
        supported_parameters: ['tools', 'temperature'],
        isFree: true,
        mayTrainOnYourPrompts: true
      },
      {
        id: 'liquid/lfm-3-1.7b:free',
        name: 'LFM',
        context_length: '262144',
        top_provider: { max_completion_tokens: 8192 },
        architecture: { input_modalities: ['text'] },
        supported_parameters: ['tools'],
        isFree: true,
        mayTrainOnYourPrompts: false
      },
      { id: 'paid/model', name: 'Paid', isFree: false },
      { id: 'kilo-auto/free', name: 'Duplicate', isFree: true },
      { id: 'bad\nid', name: 'Bad id', isFree: true },
      { id: 'no-tools:free', name: '', isFree: true, supported_parameters: [] }
    ]
  };
}

test('Kilo parser keeps only isFree models with validated display metadata', () => {
  const models = parseKiloFreeModels(samplePayload());
  assert.deepEqual(models.map((model) => model.id), [
    'kilo-auto/free',
    'liquid/lfm-3-1.7b:free',
    'no-tools:free'
  ]);
  assert.deepEqual(models[0], {
    id: 'kilo-auto/free',
    name: 'Kilo Auto Free',
    contextLength: 256000,
    maxOutputTokens: 32768,
    inputModalities: ['text', 'image'],
    supportsTools: true,
    mayTrainOnPrompts: true
  });
  assert.equal(models[1].maxOutputTokens, 8192);
  assert.equal(models[2].name, 'no-tools:free');
  assert.equal(models[2].supportsTools, false);
  assert.deepEqual(models[0].inputModalities, ['text', 'image']);
  assert.deepEqual(parseKiloFreeModels({ data: 'not-an-array' }), []);
});

test('Kilo discovery is anonymous, caches for five minutes, and exposes output limits', async () => {
  let clock = 1000;
  let calls = 0;
  const seen = [];
  const catalog = new ModelCatalog({
    now: () => clock,
    ttlMs: 1000,
    fetchImpl: async (url, options) => {
      calls += 1;
      seen.push({ url, options });
      return new Response(JSON.stringify(samplePayload()), { status: 200 });
    }
  });

  const first = await catalog.discover('kilo');
  assert.equal(calls, 1);
  assert.equal(seen[0].url, SUPPORTED_CATALOGS.kilo.url);
  assert.equal(seen[0].options.method, 'GET');
  assert.equal(seen[0].options.headers.Authorization, undefined);
  assert.equal(first.cached, false);
  assert.equal(first.stale, false);
  assert.equal(first.models.length, 3);
  assert.equal(catalog.outputLimit('kilo', 'liquid/lfm-3-1.7b:free'), 8192);
  assert.equal(catalog.outputLimit('kilo', 'not-in-catalog'), null);
  assert.equal(catalog.outputLimit('other', 'kilo-auto/free'), null);

  clock += 500;
  const cached = await catalog.discover('kilo');
  assert.equal(calls, 1);
  assert.equal(cached.cached, true);
  assert.equal(cached.stale, false);
  assert.deepEqual(cached.models, first.models);
});

test('Kilo discovery deduplicates concurrent callers and falls back to a stale catalog', async () => {
  let clock = 1000;
  let calls = 0;
  let failing = false;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const catalog = new ModelCatalog({
    now: () => clock,
    ttlMs: 1000,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) await gate;
      if (failing) {
        return new Response(JSON.stringify({ error: { message: 'temporarily unavailable' } }), {
          status: 503
        });
      }
      return new Response(JSON.stringify(samplePayload()), { status: 200 });
    }
  });

  const one = catalog.discover('kilo');
  const two = catalog.discover('kilo');
  release();
  const [a, b] = await Promise.all([one, two]);
  assert.equal(calls, 1);
  assert.equal(a.models.length, 3);
  assert.deepEqual(b.models, a.models);

  clock += 1000;
  failing = true;
  const stale = await catalog.discover('kilo');
  assert.equal(calls, 2);
  assert.equal(stale.cached, true);
  assert.equal(stale.stale, true);
  assert.match(stale.warning, /在线同步失败/);
  assert.match(stale.warning, /503/);
  assert.deepEqual(stale.models, a.models);
  assert.equal(catalog.outputLimit('kilo', 'liquid/lfm-3-1.7b:free'), 8192);

  clock += 1000;
  failing = false;
  const refreshed = await catalog.discover('kilo');
  assert.equal(calls, 3);
  assert.equal(refreshed.cached, false);
  assert.equal(refreshed.stale, false);
});

test('model discovery fails closed for unsupported providers and without a cache', async () => {
  let calls = 0;
  const catalog = new ModelCatalog({
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: 'offline' } }), { status: 502 });
    }
  });
  await assert.rejects(catalog.discover('not-a-provider'), /暂不支持在线同步/);
  assert.equal(calls, 0);
  await assert.rejects(catalog.discover('kilo'), /HTTP 502/);
  assert.equal(calls, 1);
  assert.equal(catalog.outputLimit('kilo', 'kilo-auto/free'), null);
});
