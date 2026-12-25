'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { directoryView, DIRECTORY } = require('../src/core/directory.cjs');
const { PROVIDERS } = require('../src/core/providers.cjs');

test('directory snapshot keeps provenance and unverified status visible', () => {
  const view = directoryView();
  assert.equal(view.snapshotDate, '2026-12-25');
  assert.equal(view.sourceUrl, 'https://github.com/open-free-llm-api/awesome-freellm-apis');
  assert.equal(view.verification, 'unverified');
  assert.ok(view.staleAfterDays > 0);
  assert.match(view.disclaimer, /没有逐条实测/);
  assert.equal(view.count, view.entries.length);
  assert.ok(view.entries.length >= 10);
  assert.equal(DIRECTORY.entries.length, view.entries.length);
});

test('directory entries are structurally valid and preset links resolve', () => {
  const view = directoryView();
  const ids = new Set();
  const presetIds = new Set(PROVIDERS.map((provider) => provider.id));
  for (const entry of view.entries) {
    assert.equal(typeof entry.id, 'string');
    assert.equal(ids.has(entry.id), false, `duplicate entry id ${entry.id}`);
    ids.add(entry.id);
    for (const field of ['name', 'region', 'tagline', 'limitText', 'accessLabel', 'freeLabel', 'compatibility', 'applyUrl', 'moreUrl']) {
      assert.equal(typeof entry[field], 'string', `${entry.id}.${field}`);
      assert.ok(entry[field].length > 0, `${entry.id}.${field} is empty`);
    }
    assert.ok(Number.isInteger(entry.modelCount) && entry.modelCount >= 0);
    assert.ok(Array.isArray(entry.models));
    assert.ok(entry.presetId === null || presetIds.has(entry.presetId), `unknown preset ${entry.presetId}`);
    if (entry.presetId && entry.compatibility === 'OpenAI 兼容') {
      assert.match(entry.baseUrl, /^https:\/\//);
    }
    assert.equal(entry.verification, 'unverified');
    assert.equal(entry.sourceUrl, view.sourceUrl);
  }
  assert.ok(view.entries.some((entry) => entry.presetId === 'openrouter'));
  assert.ok(view.entries.some((entry) => entry.presetId === null && entry.compatibility !== 'OpenAI 兼容'));
});

test('known free directory facts stay in the snapshot', () => {
  const view = directoryView();
  const byId = new Map(view.entries.map((entry) => [entry.id, entry]));
  assert.equal(byId.get('google-gemini').modelCount, 15);
  assert.equal(byId.get('openrouter').modelCount, 26);
  assert.match(byId.get('openrouter').limitText, /50 RPD/);
  assert.equal(byId.get('cohere').modelCount, 10);
  assert.equal(byId.get('nvidia').modelCount, 83);
  assert.equal(byId.get('modelscope').modelCount, 35);
  assert.ok(view.entries.find((entry) => entry.id === 'xai').limitText.includes('$25'));
});
