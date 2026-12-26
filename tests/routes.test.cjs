'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore } = require('../src/core/vault.cjs');
const { FakeSecretBox } = require('../src/core/secret-box.cjs');
const {
  AUTO_MODEL_ID,
  DEFAULT_ROUTE_MIN_OUTPUT_TOKENS,
  MAX_ROUTE_MIN_OUTPUT_TOKENS,
  routeAlias,
  isAutoModel,
  normalizeRouteName,
  normalizeRouteMinOutputTokens,
  normalizeRouteSteps,
  findRoute,
  routeCandidates,
  isFailoverStatus
} = require('../src/core/routes.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokendeck-routes-'));
  const filePath = path.join(dir, 'vault.json');
  const store = new VaultStore({ filePath, secretBox: new FakeSecretBox() }).load();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, filePath, store };
}

function addKey(store, label, models = ['model-a']) {
  return store.addKey({
    providerId: 'custom',
    label,
    baseUrl: `https://${label.toLowerCase().replace(/[^a-z0-9]/g, '')}.example/v1`,
    apiKey: `sk-${label.replace(/[^a-zA-Z0-9]/g, '') || 'key'}-12345678`,
    models
  });
}

test('route helpers validate names and steps, resolve aliases case-insensitively', () => {
  assert.equal(routeAlias('daily'), 'combo:daily');
  assert.equal(normalizeRouteName('  日常_1  '), '日常_1');
  assert.throws(() => normalizeRouteName(''), /起个名字/);
  assert.throws(() => normalizeRouteName('combo:daily'), /combo:/);
  assert.throws(() => normalizeRouteName('has space'), /只能包含/);
  assert.throws(() => normalizeRouteName('x'.repeat(33)), /最多 32/);

  const keys = [
    { id: 'a', label: 'A', enabled: true, models: ['m1', 'm2'] },
    { id: 'b', label: 'B', enabled: false, models: ['m3'] }
  ];
  assert.deepEqual(normalizeRouteSteps([{ keyId: 'a', model: 'm1' }], keys), [
    { keyId: 'a', model: 'm1' }
  ]);
  assert.throws(() => normalizeRouteSteps([], keys), /至少添加/);
  assert.throws(() => normalizeRouteSteps([{ keyId: 'missing', model: 'm1' }], keys), /已经不存在/);
  assert.throws(() => normalizeRouteSteps([{ keyId: 'a', model: 'other' }], keys), /未登记/);
  assert.throws(
    () =>
      normalizeRouteSteps(
        [
          { keyId: 'a', model: 'm1' },
          { keyId: 'a', model: 'm1' }
        ],
        keys
      ),
    /重复/
  );

  const routes = [{ name: 'Daily', enabled: true, steps: [] }];
  assert.equal(findRoute(routes, 'combo:DAILY'), routes[0]);
  assert.equal(findRoute(routes, 'Daily'), null);
  assert.equal(findRoute(routes, 'combo:missing'), null);
  assert.equal(isFailoverStatus(429), true);
  assert.equal(isFailoverStatus(503), true);
  assert.equal(isFailoverStatus(400), false);
  assert.equal(isFailoverStatus(422), false);
  assert.equal(isFailoverStatus(200), false);
});

test('vault routes persist and skip removed, disabled, or no-longer-listed steps', (t) => {
  const f = fixture(t);
  const a = addKey(f.store, 'Alpha', ['m1', 'm2']);
  const b = addKey(f.store, 'Bravo', ['m3']);
  const route = f.store.addRoute({
    name: 'Daily',
    steps: [
      { keyId: a.id, model: 'm1' },
      { keyId: b.id, model: 'm3' }
    ]
  });
  assert.equal(route.name, 'Daily');
  assert.equal(route.enabled, true);
  assert.equal(route.createdAt, route.updatedAt);
  assert.equal(f.store.listRouteRecords().length, 1);

  const reopened = new VaultStore({ filePath: f.filePath, secretBox: new FakeSecretBox() }).load();
  assert.deepEqual(reopened.listRouteRecords(), f.store.listRouteRecords());
  assert.throws(
    () => f.store.addRoute({ name: 'daily', steps: [{ keyId: a.id, model: 'm1' }] }),
    /已经存在/
  );
  assert.throws(
    () => f.store.addRoute({ name: 'Other', steps: [{ keyId: a.id, model: 'missing' }] }),
    /未登记/
  );
  assert.throws(
    () =>
      addKey(f.store, 'Collision', ['combo:daily']),
    /同名/
  );

  const keyRecords = reopened.listKeyRecords();
  assert.deepEqual(
    routeCandidates(route, keyRecords).map((item) => item.model),
    ['m1', 'm3']
  );
  reopened.setKeyEnabled(a.id, false);
  assert.deepEqual(
    routeCandidates(route, reopened.listKeyRecords()).map((item) => item.model),
    ['m3']
  );
  reopened.updateKey(b.id, { models: ['m4'] });
  assert.deepEqual(routeCandidates(route, reopened.listKeyRecords()), []);

  const updated = reopened.updateRoute(route.id, {
    name: 'Renamed',
    steps: [{ keyId: b.id, model: 'm4' }],
    enabled: false
  });
  assert.equal(updated.name, 'Renamed');
  assert.equal(updated.enabled, false);
  assert.equal(reopened.setRouteEnabled(route.id, true).enabled, true);
  assert.throws(() => reopened.updateRoute(route.id, { steps: [{ keyId: a.id, model: 'm1' }], name: 'x'.repeat(33) }), /最多 32/);
  assert.equal(reopened.removeRoute(route.id), route.id);
  assert.equal(reopened.listRouteRecords().length, 0);
});

test('old vaults without routes load with an empty route list', (t) => {
  const f = fixture(t);
  const raw = JSON.parse(fs.readFileSync(f.filePath, 'utf8'));
  delete raw.routes;
  fs.writeFileSync(f.filePath, JSON.stringify(raw));
  const reopened = new VaultStore({ filePath: f.filePath, secretBox: new FakeSecretBox() }).load();
  assert.deepEqual(reopened.listRouteRecords(), []);
});

test('auto is reserved and a default route survives reload until it is removed or cleared', (t) => {
  assert.equal(AUTO_MODEL_ID, 'auto');
  assert.equal(isAutoModel(' AUTO '), true);
  assert.equal(isAutoModel('auto-model'), false);
  assert.equal(isAutoModel(null), false);

  const f = fixture(t);
  const a = addKey(f.store, 'Alpha', ['m1']);
  const b = addKey(f.store, 'Bravo', ['m2']);
  assert.equal(f.store.getDefaultRouteId(), null);
  assert.throws(() => addKey(f.store, 'Reserved', ['AUTO']), /保留/);

  const daily = f.store.addRoute({
    name: 'daily',
    steps: [
      { keyId: a.id, model: 'm1' },
      { keyId: b.id, model: 'm2' }
    ]
  });
  assert.equal(f.store.setDefaultRouteId(daily.id), daily.id);
  assert.equal(f.store.getDefaultRouteId(), daily.id);

  const reopened = new VaultStore({ filePath: f.filePath, secretBox: new FakeSecretBox() }).load();
  assert.equal(reopened.getDefaultRouteId(), daily.id);
  reopened.setRouteEnabled(daily.id, false);
  assert.throws(() => reopened.setDefaultRouteId(daily.id), /先启用/);
  reopened.setRouteEnabled(daily.id, true);
  assert.equal(reopened.setDefaultRouteId(daily.id), daily.id);
  assert.throws(() => reopened.setDefaultRouteId('missing'), /找不到/);
  reopened.removeRoute(daily.id);
  assert.equal(reopened.getDefaultRouteId(), null);

  const later = reopened.addRoute({
    name: 'later',
    steps: [{ keyId: b.id, model: 'm2' }]
  });
  reopened.setDefaultRouteId(later.id);
  assert.equal(reopened.setDefaultRouteId(null), null);
  assert.equal(reopened.getDefaultRouteId(), null);
});

test('route output floor defaults to 512, validates persisted values, and accepts zero', (t) => {
  assert.equal(DEFAULT_ROUTE_MIN_OUTPUT_TOKENS, 512);
  assert.equal(MAX_ROUTE_MIN_OUTPUT_TOKENS, 8192);
  assert.equal(normalizeRouteMinOutputTokens(undefined), 512);
  assert.equal(normalizeRouteMinOutputTokens(null), 512);
  assert.equal(normalizeRouteMinOutputTokens(0), 0);
  assert.equal(normalizeRouteMinOutputTokens('2048'), 2048);
  assert.throws(() => normalizeRouteMinOutputTokens(-1), /0 到 8192/);
  assert.throws(() => normalizeRouteMinOutputTokens(513.5), /0 到 8192/);
  assert.throws(() => normalizeRouteMinOutputTokens(8193), /0 到 8192/);
  assert.throws(() => normalizeRouteMinOutputTokens('lots'), /0 到 8192/);

  const f = fixture(t);
  const a = addKey(f.store, 'Alpha', ['m1']);
  const b = addKey(f.store, 'Bravo', ['m2']);
  const route = f.store.addRoute({
    name: 'budgeted',
    steps: [
      { keyId: a.id, model: 'm1' },
      { keyId: b.id, model: 'm2' }
    ],
    minOutputTokens: 1024
  });
  assert.equal(route.minOutputTokens, 1024);
  assert.equal(f.store.updateRoute(route.id, { name: 'renamed' }).minOutputTokens, 1024);
  assert.equal(f.store.updateRoute(route.id, { minOutputTokens: 0 }).minOutputTokens, 0);
  assert.throws(() => f.store.updateRoute(route.id, { minOutputTokens: 9000 }), /0 到 8192/);

  const raw = JSON.parse(fs.readFileSync(f.filePath, 'utf8'));
  delete raw.routes[0].minOutputTokens;
  fs.writeFileSync(f.filePath, JSON.stringify(raw));
  const reopened = new VaultStore({ filePath: f.filePath, secretBox: new FakeSecretBox() }).load();
  assert.equal(reopened.listRouteRecords()[0].minOutputTokens, 512);
});
