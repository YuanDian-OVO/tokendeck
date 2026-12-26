'use strict';

/**
 * Real Electron smoke test: isolated workspace profile, real safeStorage/DPAPI,
 * real IPC and a real loopback gateway. It never contacts a provider because
 * the synthetic key is only checked locally and the gateway model list does
 * not require an upstream request.
 *
 * Coverage includes the key lifecycle, clipboard copy, gateway bearer auth,
 * and a full process close + relaunch against the same profile.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const electronPath = require('electron');

const root = path.resolve(__dirname, '..');
const profileDir = path.join(root, '.tmp', 'e2e-profile');
const packagedExe = process.env.TOKENDECK_E2E_EXE && path.resolve(process.env.TOKENDECK_E2E_EXE);
const secret = 'sk-e2e-dpapi-0123456789abcdef';
const keyLabel = 'E2E 临时密钥';

function launchApp(env) {
  const launchArgs = ['--no-sandbox', `--user-data-dir=${profileDir}`];
  if (!packagedExe) launchArgs.push('.');
  return electron.launch({
    executablePath: packagedExe || electronPath,
    args: launchArgs,
    cwd: root,
    env,
    timeout: 60000
  });
}

function watchPage(page, errors) {
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
}

async function waitForClipboard(electronApp, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  let current = '';
  while (Date.now() < deadline) {
    current = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    if (current === secret) return current;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return current;
}

async function main() {
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  let electronApp = null;
  let originalClipboard = null;
  let clipboardRestored = false;
  let success = false;
  const pageErrors = [];

  try {
    electronApp = await launchApp(env);
    const firstPid = electronApp.process().pid;
    let page = await electronApp.firstWindow({ timeout: 30000 });
    watchPage(page, pageErrors);

    await page.waitForSelector('.app-shell', { timeout: 30000 });
    await page.waitForFunction(() => document.title.includes('TokenDeck'));
    await page.waitForTimeout(500);

    originalClipboard = await electronApp.evaluate(({ clipboard }) => clipboard.readText());

    const initial = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(initial.app.dpapiAvailable, true, 'Windows DPAPI should be available in Electron');
    assert.equal(initial.app.platform, 'win32');
    assert.equal(initial.keys.length, 0, 'the e2e profile should start empty');
    assert.equal(initial.gateway.running, true, 'the fresh profile gateway should be listening');
    assert.equal(initial.gateway.host, '127.0.0.1');

    // 1) Create a synthetic key entirely through the UI.
    await page.locator('.topbar-right .btn-primary').click();
    await page.waitForSelector('.key-modal');
    await page.locator('.key-modal select').selectOption('custom');
    await page.locator('.key-modal input[type="text"]').fill(keyLabel);
    await page.locator('.key-modal input[type="url"]').fill('https://example.invalid/v1');
    await page.locator('.key-modal .secret-field input').fill(secret);
    await page.locator('.key-modal textarea').fill('e2e-model');
    await page.locator('.key-modal').getByRole('button', { name: /加密保存/ }).click();
    await page.waitForSelector('.key-modal', { state: 'detached', timeout: 15000 });

    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /密钥工作台/ }).click();
    await page.waitForSelector('.key-card');
    await page.waitForFunction((label) => document.body.innerText.includes(label), keyLabel);

    const afterAdd = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(afterAdd.keys.length, 1);
    assert.equal(afterAdd.keys[0].label, keyLabel);
    assert.equal(afterAdd.keys[0].unreadable, false);
    assert.equal(afterAdd.keys[0].models[0], 'e2e-model');
    assert.ok(!JSON.stringify(afterAdd).includes(secret), 'renderer state must never contain the plaintext key');

    const vaultPath = path.join(profileDir, 'vault.json');
    const rawVault = fs.readFileSync(vaultPath, 'utf8');
    assert.ok(!rawVault.includes(secret), 'vault.json must not contain the plaintext key');
    assert.equal(JSON.parse(rawVault).keys[0].secret.scheme, 'dpapi-v1');

    // 2) Reveal/hide uses the IPC decrypt path and returns the same key.
    await page.getByRole('button', { name: '显示密钥' }).click();
    await page.waitForFunction(
      (expected) => [...document.querySelectorAll('.secret-value')].some((node) => node.textContent === expected),
      secret
    );
    await page.getByRole('button', { name: '隐藏密钥' }).click();
    await page.waitForFunction(
      (expected) => !document.body.innerText.includes(expected),
      secret
    );

    // 3) Copying while the key is masked decrypts in main and writes the
    // plaintext key to the real Windows clipboard, exactly as the UI promises.
    await page.getByRole('button', { name: '复制明文密钥' }).click();
    const copiedKey = await waitForClipboard(electronApp);
    assert.equal(copiedKey, secret, 'copying a key should place the same plaintext key on the clipboard');

    // 4) The real loopback gateway requires its bearer token and lists our model.
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /统一调用入口/ }).click();
    await page.waitForFunction(() => document.title.includes('统一调用入口'));
    await page.getByRole('button', { name: /复制令牌/ }).click();
    await page.waitForTimeout(200);
    const gatewayToken = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(gatewayToken, /^td_[A-Za-z0-9_-]{20,}$/, 'the UI should copy the raw gateway token for local client setup');

    const base = `http://127.0.0.1:${afterAdd.gateway.port}`;
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const unauthorized = await fetch(`${base}/v1/models`);
    assert.equal(unauthorized.status, 401, 'gateway model list must require the bearer token');
    const models = await fetch(`${base}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` }
    });
    assert.equal(models.status, 200);
    const modelsJson = await models.json();
    assert.ok(
      Array.isArray(modelsJson.data) && modelsJson.data.some((item) => item.id === 'e2e-model'),
      'the gateway should expose the enabled key model'
    );

    // Restore the user's clipboard before closing the first app instance.
    await electronApp.evaluate(({ clipboard }, text) => clipboard.writeText(text), originalClipboard);
    clipboardRestored = true;

    // 5) Fully close the app, then relaunch it against the same DPAPI profile.
    // The key record, decryptability, UI rendering and gateway token must all
    // survive a real process restart.
    await electronApp.close();
    electronApp = null;
    await new Promise((resolve) => setTimeout(resolve, 500));

    electronApp = await launchApp(env);
    const secondPid = electronApp.process().pid;
    assert.notEqual(secondPid, firstPid, 'relaunch should create a new main process');
    page = await electronApp.firstWindow({ timeout: 30000 });
    watchPage(page, pageErrors);

    await page.waitForSelector('.app-shell', { timeout: 30000 });
    await page.waitForFunction(() => document.title.includes('TokenDeck'));
    await page.waitForSelector('nav[aria-label="主导航"]', { timeout: 30000 });

    const restarted = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(restarted.keys.length, 1, 'the key record should persist across a full restart');
    assert.equal(restarted.keys[0].id, afterAdd.keys[0].id);
    assert.equal(restarted.keys[0].label, keyLabel);
    assert.equal(restarted.keys[0].unreadable, false, 'DPAPI must decrypt the persisted key after restart');
    assert.equal(restarted.keys[0].enabled, true);
    assert.deepEqual(restarted.keys[0].models, ['e2e-model']);
    assert.equal(restarted.gateway.running, true, 'the loopback gateway should start again after relaunch');

    const modelsAfterRestart = await fetch(`${base}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` }
    });
    assert.equal(modelsAfterRestart.status, 200, 'the persisted gateway token should still work after restart');
    const restartedModels = await modelsAfterRestart.json();
    assert.ok(
      Array.isArray(restartedModels.data) && restartedModels.data.some((item) => item.id === 'e2e-model'),
      'the restarted gateway should list the persisted model'
    );

    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /密钥工作台/ }).click();
    await page.waitForSelector('.key-card');
    await page.waitForFunction((label) => document.body.innerText.includes(label), keyLabel);

    await page.getByRole('button', { name: '显示密钥' }).click();
    await page.waitForFunction(
      (expected) => [...document.querySelectorAll('.secret-value')].some((node) => node.textContent === expected),
      secret
    );
    await page.getByRole('button', { name: '隐藏密钥' }).click();
    await page.waitForFunction(
      (expected) => !document.body.innerText.includes(expected),
      secret
    );

    // 6) The real UI reported no uncaught page errors in either process.
    assert.deepEqual(pageErrors, [], `renderer errors: ${pageErrors.join('; ')}`);

    success = true;
    console.log(
      `TokenDeck E2E passed${packagedExe ? ' (packaged app)' : ''}: Electron window -> UI add key -> dpapi-v1 vault -> reveal/hide -> clipboard copy -> loopback gateway bearer auth/models -> full restart persisted key/DPAPI/gateway token.`
    );
  } finally {
    if (electronApp) {
      if (originalClipboard !== null && !clipboardRestored) {
        try {
          await electronApp.evaluate(({ clipboard }, text) => clipboard.writeText(text), originalClipboard);
          clipboardRestored = true;
        } catch {
          // Best-effort clipboard restoration only; never hide the real failure.
        }
      }
      await electronApp.close().catch(() => {});
    }
    // Keep the profile after a failure for debugging; remove it on success.
    if (success) {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
