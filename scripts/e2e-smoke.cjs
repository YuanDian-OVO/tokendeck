'use strict';

/**
 * Real Electron smoke test: isolated workspace profile, real safeStorage/DPAPI,
 * real IPC and a real loopback gateway. It never contacts a provider: the
 * gateway talks to a loopback mock upstream that rejects the primary model
 * with a simulated 429 and accepts the backup model.
 *
 * Coverage includes the key lifecycle, clipboard copy, gateway bearer auth,
 * a combo route created through the UI with real failover and attempt
 * metadata, and a full process close + relaunch against the same profile.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const electronPath = require('electron');
const { version: packageVersion } = require('../package.json');

const root = path.resolve(__dirname, '..');
const profileDir = path.join(root, '.tmp', 'e2e-profile');
const packagedExe = process.env.TOKENDECK_E2E_EXE && path.resolve(process.env.TOKENDECK_E2E_EXE);
const secret = 'sk-e2e-dpapi-0123456789abcdef';
const keyLabel = 'E2E 临时密钥';
const primaryModel = 'e2e-model';
const backupModel = 'e2e-backup-model';
const routeName = 'daily';

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function startMockUpstream() {
  const requests = [];
  const server = http.createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'invalid json' } }));
        return;
      }
      requests.push({ model: body.model, authorization: request.headers.authorization || '' });
      if (body.model === primaryModel) {
        response.writeHead(429, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({ error: { message: 'simulated primary rate limit', type: 'rate_limit_error' } })
        );
        return;
      }
      if (body.model === backupModel) {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            id: 'chatcmpl-e2e',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: backupModel,
            choices: [{ index: 0, message: { role: 'assistant', content: 'fallback ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 }
          })
        );
        return;
      }
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'unexpected model' } }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, requests }));
  });
}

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
  // A developer or the packaged app may already own the default gateway port.
  // This profile has no user data yet, so choose a free port and let the real
  // DPAPI code generate the gateway token when TokenDeck starts.
  const testGatewayPort = await findFreePort();
  fs.writeFileSync(
    path.join(profileDir, 'vault.json'),
    JSON.stringify({
      version: 1,
      keys: [],
      routes: [],
      settings: { gateway: { enabled: true, port: testGatewayPort, token: null } }
    })
  );

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  let electronApp = null;
  let mockUpstream = null;
  let originalClipboard = null;
  let clipboardRestored = false;
  let success = false;
  const pageErrors = [];

  try {
    const started = await startMockUpstream();
    mockUpstream = started.server;
    const mockBase = `http://127.0.0.1:${mockUpstream.address().port}/v1`;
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
    assert.equal(initial.app.version, packageVersion, 'the UI must report the packaged app version');
    assert.equal(initial.app.gatewayVersion, packageVersion, 'gateway and app versions must not drift');
    assert.equal(initial.keys.length, 0, 'the e2e profile should start empty');
    assert.equal(
      initial.gateway.running,
      true,
      `the fresh profile gateway should be listening: ${JSON.stringify(initial.gateway)}`
    );
    assert.equal(initial.gateway.host, '127.0.0.1');

    // 1) Create a synthetic key entirely through the UI.
    await page.locator('.topbar-right .btn-primary').click();
    await page.waitForSelector('.key-modal');
    await page.locator('.key-modal select').selectOption('custom');
    await page.locator('.key-modal input[type="text"]').fill(keyLabel);
    await page.locator('.key-modal input[type="url"]').fill(mockBase);
    await page.locator('.key-modal .secret-field input').fill(secret);
    await page.locator('.key-modal textarea').fill(`${primaryModel}\n${backupModel}`);
    await page.locator('.key-modal').getByRole('button', { name: /加密保存/ }).click();
    await page.waitForSelector('.key-modal', { state: 'detached', timeout: 15000 });

    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /密钥工作台/ }).click();
    await page.waitForSelector('.key-card');
    await page.waitForFunction((label) => document.body.innerText.includes(label), keyLabel);

    const afterAdd = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(afterAdd.keys.length, 1);
    assert.equal(afterAdd.keys[0].label, keyLabel);
    assert.equal(afterAdd.keys[0].unreadable, false);
    assert.deepEqual(afterAdd.keys[0].models, [primaryModel, backupModel]);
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
      Array.isArray(modelsJson.data) && modelsJson.data.some((item) => item.id === primaryModel),
      'the gateway should expose the enabled key models'
    );
    assert.ok(modelsJson.data.some((item) => item.id === backupModel));

    // 4b) Create an ordered combo route through the real route form. The key
    // has two models; the UI should start with the first and add the unused
    // second model as the backup step. Then call combo:daily through the real
    // gateway and check the actual 429 -> backup switch and attempt metadata.
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /组合路由/ }).click();
    await page.waitForFunction(() => document.title.includes('组合路由'));
    await page.getByRole('button', { name: '新增路由' }).click();
    await page.waitForSelector('.route-modal');
    await page.locator('.route-modal input[type="text"]').fill(routeName);
    await page.getByRole('button', { name: '添加线路' }).click();
    const secondStep = page.locator('.route-editor-step').nth(1);
    assert.equal(await secondStep.locator('select[aria-label="第 2 段模型"]').inputValue(), backupModel);
    assert.equal(
      await page.locator('.route-editor-step').nth(0).locator('select[aria-label="第 1 段模型"]').inputValue(),
      primaryModel
    );
    await page.getByRole('button', { name: '创建路由' }).click();
    await page.waitForSelector('.route-modal', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('.route-card');
    const routedState = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(routedState.routes.length, 1);
    assert.equal(routedState.routes[0].name, routeName);
    assert.equal(routedState.routes[0].enabled, true);
    assert.deepEqual(
      routedState.routes[0].steps.map((step) => step.model),
      [primaryModel, backupModel],
      'the first model must be primary and the second model the backup'
    );

    const modelsWithRoute = await fetch(`${base}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` }
    });
    assert.equal(modelsWithRoute.status, 200);
    const modelsWithRouteJson = await modelsWithRoute.json();
    assert.ok(
      modelsWithRouteJson.data.some((item) => item.id === `combo:${routeName}`),
      'the gateway model list should expose the enabled combo alias'
    );

    const requestsBeforeRouteCall = started.requests.length;
    const routedResponse = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: `combo:${routeName}`, messages: [{ role: 'user', content: 'hi' }] })
    });
    assert.equal(routedResponse.status, 200, 'combo:daily should recover through the backup model');
    const routedJson = await routedResponse.json();
    assert.equal(routedJson.choices[0].message.content, 'fallback ok');
    const failoverRequests = started.requests.slice(requestsBeforeRouteCall);
    assert.deepEqual(
      failoverRequests.map((item) => item.model),
      [primaryModel, backupModel],
      'gateway should try the primary then the backup exactly once'
    );
    assert.ok(failoverRequests.every((item) => item.authorization === `Bearer ${secret}`));
    assert.ok(failoverRequests.every((item) => !item.authorization.includes(gatewayToken)));

    let routeAfterFailover = null;
    let usageAfterFailover = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      routeAfterFailover = await page.evaluate(() => window.tokenDeck.getState());
      usageAfterFailover = routeAfterFailover.usage.calls[0];
      if (usageAfterFailover && usageAfterFailover.routeName === routeName) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(usageAfterFailover.model, `combo:${routeName}`);
    assert.equal(usageAfterFailover.ok, true);
    assert.equal(usageAfterFailover.routeName, routeName);
    assert.deepEqual(
      usageAfterFailover.attempts.map((attempt) => [attempt.model, attempt.ok, attempt.httpStatus]),
      [
        [primaryModel, false, 429],
        [backupModel, true, 200]
      ]
    );
    assert.equal(usageAfterFailover.totalTokens, 10);
    assert.equal(routeAfterFailover.usage.summary.routeCalls, 1);
    assert.equal(routeAfterFailover.usage.summary.recoveredCalls, 1);

    // 4c) Set the route as the auto default through the UI. The client can now
    // use model "auto"; the gateway resolves the saved route on every request.
    await page.getByRole('button', { name: '设为 auto 默认' }).click();
    await page.waitForFunction(() =>
      window.tokenDeck.getState().then((state) => state.gateway.defaultRouteId === state.routes[0]?.id)
    );
    const autoState = await page.evaluate(() => window.tokenDeck.getState());
    assert.equal(autoState.gateway.defaultRouteId, routedState.routes[0].id);
    assert.ok((await page.locator('.route-auto-banner').innerText()).includes('model: auto'));

    const modelsWithAuto = await fetch(`${base}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` }
    });
    assert.equal(modelsWithAuto.status, 200);
    const modelsWithAutoJson = await modelsWithAuto.json();
    assert.equal(
      modelsWithAutoJson.data.filter((item) => item.id === 'auto').length,
      1,
      'the gateway should list auto exactly once after a default route is selected'
    );

    const requestsBeforeAutoCall = started.requests.length;
    const autoResponse = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${gatewayToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] })
    });
    assert.equal(autoResponse.status, 200, 'model:auto should follow the saved default route');
    const autoJson = await autoResponse.json();
    assert.equal(autoJson.choices[0].message.content, 'fallback ok');
    const autoRequests = started.requests.slice(requestsBeforeAutoCall);
    assert.deepEqual(
      autoRequests.map((item) => item.model),
      [backupModel],
      'the primary is cooling down after the combo call, so auto should use the healthy route candidate'
    );

    let autoCall = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const latestState = await page.evaluate(() => window.tokenDeck.getState());
      autoCall = latestState.usage.calls[0];
      if (autoCall && autoCall.model === 'auto' && autoCall.routeName === routeName) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(autoCall.model, 'auto');
    assert.equal(autoCall.routeName, routeName);
    assert.equal(autoCall.ok, true);
    assert.deepEqual(
      autoCall.attempts.map((attempt) => [attempt.model, attempt.ok, attempt.httpStatus]),
      [[backupModel, true, 200]]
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
    assert.deepEqual(restarted.keys[0].models, [primaryModel, backupModel]);
    assert.equal(restarted.gateway.running, true, 'the loopback gateway should start again after relaunch');
    assert.equal(restarted.routes.length, 1, 'the combo route should persist across restart');
    assert.equal(restarted.routes[0].name, routeName);
    assert.equal(restarted.gateway.defaultRouteId, restarted.routes[0].id, 'the auto default should persist');
    assert.deepEqual(
      restarted.routes[0].steps.map((step) => step.model),
      [primaryModel, backupModel]
    );

    const modelsAfterRestart = await fetch(`${base}/v1/models`, {
      headers: { Authorization: `Bearer ${gatewayToken}` }
    });
    assert.equal(modelsAfterRestart.status, 200, 'the persisted gateway token should still work after restart');
    const restartedModels = await modelsAfterRestart.json();
    assert.ok(
      Array.isArray(restartedModels.data) && restartedModels.data.some((item) => item.id === primaryModel),
      'the restarted gateway should list the persisted model'
    );
    assert.ok(restartedModels.data.some((item) => item.id === `combo:${routeName}`));
    assert.equal(restartedModels.data.filter((item) => item.id === 'auto').length, 1);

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
    await page.locator('nav[aria-label="主导航"]').getByRole('button', { name: /组合路由/ }).click();
    await page.waitForSelector('.route-card');
    await page.waitForFunction((alias) => document.body.innerText.includes(alias), `combo:${routeName}`);

    // 6) The real UI reported no uncaught page errors in either process.
    assert.deepEqual(pageErrors, [], `renderer errors: ${pageErrors.join('; ')}`);

    success = true;
    console.log(
      `TokenDeck E2E passed${packagedExe ? ' (packaged app)' : ''}: Electron window -> UI add key -> dpapi-v1 vault -> reveal/hide -> clipboard copy -> UI create combo route -> real 429-to-backup failover and attempt metadata -> UI set auto default -> model:auto routed -> full restart persisted key/route/auto default/DPAPI/gateway token.`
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
    if (mockUpstream) {
      mockUpstream.closeAllConnections?.();
      await new Promise((resolve) => mockUpstream.close(resolve));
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
