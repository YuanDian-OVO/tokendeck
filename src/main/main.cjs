'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  safeStorage,
  shell
} = require('electron');
const { ElectronSecretBox } = require('../core/secret-box.cjs');
const { VaultStore, VaultError } = require('../core/vault.cjs');
const { UsageStore } = require('../core/usage.cjs');
const { GatewayServer, GATEWAY_VERSION } = require('../core/gateway.cjs');
const { allProviderViews, getProvider } = require('../core/providers.cjs');
const { directoryView } = require('../core/directory.cjs');
const { UserError, isHttpUrl, normalizePort } = require('../core/security.cjs');
const { testConnectivity } = require('../core/connectivity.cjs');
const { queryQuota } = require('../core/quota.cjs');
const { ModelCatalog } = require('../core/model-catalog.cjs');
const { version: APP_VERSION } = require('../../package.json');

const APP_NAME = 'TokenDeck';
// Isolated data directories (tests, portable profiles) must not contend with
// the user's normal TokenDeck instance for Electron's single-instance lock.
const dataDirOverride = process.env.TOKENDECK_DATA_DIR
  ? path.resolve(process.env.TOKENDECK_DATA_DIR)
  : null;
if (dataDirOverride) app.setPath('userData', dataDirOverride);

let mainWindow = null;
let vault = null;
let usage = null;
let modelCatalog = null;
let gateway = null;
let dataDir = null;
let gatewayStartError = null;
let ipcRegistered = false;
const checkInFlight = new Set();
const quotaInFlight = new Set();

function publicError(error) {
  if (error instanceof UserError || error instanceof VaultError) return error.message;
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message;
  return '操作失败，请查看应用日志后再试。';
}

function ok(extra = {}) {
  return { ok: true, ...extra };
}

function fail(error) {
  return { ok: false, error: publicError(error) };
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return ok(await handler(event, ...args));
    } catch (error) {
      return fail(error);
    }
  });
}

function decryptStoredKey(id) {
  try {
    return vault.getKeySecret(String(id));
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('无法解密这把密钥。Windows 账户可能已经变更，或密文已损坏；请重新保存它以恢复使用。');
  }
}

function buildState() {
  let tokenMasked = null;
  try {
    const token = vault.getGatewayToken();
    if (token) tokenMasked = `td_••••••••${token.slice(-4)}`;
  } catch {
    tokenMasked = null;
  }
  const gatewayStatus = gateway.status();
  const configuredPort = vault.getGatewayPort();
  return {
    app: {
      name: APP_NAME,
      version: APP_VERSION,
      platform: process.platform,
      dataDir,
      dpapiAvailable: vault.secretBox.isAvailable(),
      gatewayVersion: GATEWAY_VERSION
    },
    providers: allProviderViews(),
    directory: directoryView(),
    keys: vault.listKeyViews(),
    routes: vault.listRouteRecords(),
    gateway: {
      running: gatewayStatus.running,
      host: gatewayStatus.host,
      port: gatewayStatus.running ? gatewayStatus.port : configuredPort,
      configuredPort,
      defaultRouteId: vault.getDefaultRouteId(),
      enabled: vault.getGatewayEnabled(),
      tokenMasked,
      cooldowns: gateway.cooldownSnapshot(),
      error: gatewayStartError
    },
    usage: {
      summary: usage.summary(),
      calls: usage.listCalls()
    },
    generatedAt: new Date().toISOString()
  };
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('state:changed', buildState());
  }
}

async function enableGateway() {
  vault.setGatewayEnabled(true);
  try {
    await gateway.start(vault.getGatewayPort());
    gatewayStartError = null;
  } catch (error) {
    gatewayStartError = publicError(error);
  }
}

async function disableGateway() {
  vault.setGatewayEnabled(false);
  await gateway.stop();
  gatewayStartError = null;
}

function registerIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('app:get-state', async () => buildState());

  handle('keys:add', async (_event, input) => {
    vault.addKey(input || {});
    broadcastState();
    return {};
  });

  handle('keys:update', async (_event, id, patch) => {
    if (typeof id !== 'string') throw new UserError('缺少要修改的密钥 ID。');
    vault.updateKey(id, patch || {});
    broadcastState();
    return {};
  });

  handle('keys:remove', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少要删除的密钥 ID。');
    vault.removeKey(id);
    broadcastState();
    return {};
  });

  handle('keys:set-enabled', async (_event, id, enabled) => {
    if (typeof id !== 'string') throw new UserError('缺少密钥 ID。');
    vault.setKeyEnabled(id, Boolean(enabled));
    broadcastState();
    return {};
  });

  handle('keys:check', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少要测活的密钥 ID。');
    if (checkInFlight.has(id)) throw new UserError('这把密钥正在测活，请稍候。');
    checkInFlight.add(id);
    try {
      const record = vault.getKeyRecord(id);
      const secret = decryptStoredKey(id);
      const result = await testConnectivity({
        apiKey: secret,
        baseUrl: record.baseUrl,
        models: record.models,
        providerId: record.providerId
      });
      vault.updateKeyCheck(id, result);
      broadcastState();
      return { result };
    } finally {
      checkInFlight.delete(id);
    }
  });

  handle('keys:quota', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少要查询余额的密钥 ID。');
    if (quotaInFlight.has(id)) throw new UserError('这把密钥正在查询余额，请稍候。');
    const record = vault.getKeyRecord(id);
    const provider = getProvider(record.providerId);
    if (!provider || !provider.balance) {
      throw new UserError((provider && provider.balanceHint) || '这个服务商没有统一的余额查询接口。');
    }
    quotaInFlight.add(id);
    try {
      const secret = decryptStoredKey(id);
      const result = await queryQuota({
        providerId: record.providerId,
        apiKey: secret,
        baseUrl: record.baseUrl
      });
      vault.updateKeyQuota(id, result);
      broadcastState();
      return { result };
    } finally {
      quotaInFlight.delete(id);
    }
  });

  handle('keys:reveal', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少密钥 ID。');
    const record = vault.getKeyRecord(id);
    const secret = decryptStoredKey(id);
    if (getProvider(record.providerId)?.keyless && !secret) {
      throw new UserError('这个免登录入口使用匿名凭证，没有可显示的 API Key。');
    }
    return { apiKey: secret };
  });

  handle('keys:copy-secret', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少密钥 ID。');
    const record = vault.getKeyRecord(id);
    const secret = decryptStoredKey(id);
    if (getProvider(record.providerId)?.keyless && !secret) {
      throw new UserError('这个免登录入口使用匿名凭证，没有可复制的 API Key。');
    }
    clipboard.writeText(secret);
    return {};
  });

  handle('models:discover', async (_event, providerId) => {
    if (typeof providerId !== 'string' || !providerId.trim()) {
      throw new UserError('缺少要同步模型目录的服务商。');
    }
    const provider = getProvider(providerId);
    if (!provider || !provider.modelCatalog) {
      throw new UserError('这个服务商暂不支持在线同步免费模型。');
    }
    return { catalog: await modelCatalog.discover(providerId) };
  });

  handle('routes:add', async (_event, input) => {
    vault.addRoute(input || {});
    broadcastState();
    return {};
  });

  handle('routes:update', async (_event, id, patch) => {
    if (typeof id !== 'string') throw new UserError('缺少要修改的路由 ID。');
    vault.updateRoute(id, patch || {});
    broadcastState();
    return {};
  });

  handle('routes:set-enabled', async (_event, id, enabled) => {
    if (typeof id !== 'string') throw new UserError('缺少路由 ID。');
    vault.setRouteEnabled(id, Boolean(enabled));
    broadcastState();
    return {};
  });

  handle('routes:remove', async (_event, id) => {
    if (typeof id !== 'string') throw new UserError('缺少要删除的路由 ID。');
    vault.removeRoute(id);
    broadcastState();
    return {};
  });

  handle('routes:set-default', async (_event, id) => {
    if (id !== null && typeof id !== 'string') throw new UserError('默认路由 ID 无效。');
    vault.setDefaultRouteId(id);
    broadcastState();
    return {};
  });

  handle('gateway:set-enabled', async (_event, enabled) => {
    if (enabled) await enableGateway();
    else await disableGateway();
    broadcastState();
    return {};
  });

  handle('gateway:set-port', async (_event, rawPort) => {
    const port = normalizePort(rawPort);
    vault.setGatewayPort(port);
    if (gateway.status().running || vault.getGatewayEnabled()) {
      try {
        await gateway.restart(vault.getGatewayPort());
        gatewayStartError = null;
      } catch (error) {
        gatewayStartError = publicError(error);
      }
    }
    broadcastState();
    return {};
  });

  handle('gateway:rotate-token', async () => {
    vault.rotateGatewayToken();
    broadcastState();
    return {};
  });

  handle('gateway:copy-token', async () => {
    clipboard.writeText(vault.getGatewayToken());
    return {};
  });

  handle('gateway:clear-cooldown', async (_event, keyId, model) => {
    if (typeof keyId !== 'string' || typeof model !== 'string') {
      throw new UserError('缺少要恢复的候选线路。');
    }
    const cleared = gateway.clearCooldown(keyId, model);
    if (cleared) broadcastState();
    return { cleared };
  });

  handle('usage:clear', async () => {
    const count = usage.clear();
    broadcastState();
    return { count };
  });

  handle('app:copy-text', async (_event, text) => {
    const value = String(text ?? '');
    if (value.length > 10000) throw new UserError('要复制的文本过长。');
    clipboard.writeText(value);
    return {};
  });

  handle('app:open-external', async (_event, url) => {
    if (!isHttpUrl(url)) throw new UserError('只允许打开 http(s) 链接。');
    await shell.openExternal(String(url));
    return {};
  });

  handle('app:open-data-dir', async () => {
    const problem = await shell.openPath(dataDir);
    if (problem) throw new UserError(`无法打开数据目录：${problem}`);
    return {};
  });

  handle('app:test-dpapi', async () => {
    const box = new ElectronSecretBox(safeStorage, process.platform);
    if (!box.isAvailable()) {
      throw new UserError('Windows DPAPI 当前不可用，暂时无法加密或解密密钥。');
    }
    const sample = `tokendeck-dpapi-selftest-${Date.now()}`;
    const envelope = box.encrypt(sample);
    if (!envelope.data || envelope.data.includes(sample)) {
      throw new UserError('DPAPI 自检失败：密文中出现了意外内容。');
    }
    if (box.decrypt(envelope) !== sample) {
      throw new UserError('DPAPI 自检失败：解密结果与原内容不一致。');
    }
    return { message: 'DPAPI 加解密自检通过（未写入任何数据）。' };
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: APP_NAME,
    backgroundColor: '#f4f2ec',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) mainWindow.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      if (isHttpUrl(url)) shell.openExternal(url).catch(() => {});
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html'));
  }
}

function focusWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function bootstrap() {
  app.setAppUserModelId('com.tokendeck.app');
  Menu.setApplicationMenu(null);

  dataDir = dataDirOverride || app.getPath('userData');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (error) {
    dialog.showErrorBox(APP_NAME, `无法创建数据目录：\n${dataDir}\n\n${error.message}`);
    app.quit();
    return;
  }

  const secretBox = new ElectronSecretBox(safeStorage, process.platform);
  vault = new VaultStore({
    filePath: path.join(dataDir, 'vault.json'),
    secretBox
  });
  try {
    vault.load();
  } catch (error) {
    dialog.showErrorBox(
      `${APP_NAME} 无法打开保险库`,
      `${error.message}\n\n数据文件：${path.join(dataDir, 'vault.json')}\n\nTokenDeck 没有改写这个文件。请先备份并检查它，再重新打开应用。`
    );
    app.quit();
    return;
  }

  usage = new UsageStore({ filePath: path.join(dataDir, 'usage.json') });
  try {
    usage.load();
  } catch (error) {
    dialog.showErrorBox(APP_NAME, error.message);
    app.quit();
    return;
  }

  modelCatalog = new ModelCatalog();
  gateway = new GatewayServer({
    vault,
    usage,
    modelCatalog,
    onUsageRecorded: () => broadcastState()
  });
  registerIpc();
  if (vault.getGatewayEnabled()) {
    try {
      await gateway.start(vault.getGatewayPort());
      gatewayStartError = null;
    } catch (error) {
      gatewayStartError = publicError(error);
    }
  }
  createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusWindow);
  app.whenReady().then(bootstrap).catch((error) => {
    dialog.showErrorBox(APP_NAME, `启动失败：\n${error && error.message ? error.message : '未知错误'}`);
    app.quit();
  });
  app.on('before-quit', () => {
    if (gateway) gateway.stop().catch(() => {});
  });
  app.on('window-all-closed', () => {
    if (gateway) gateway.stop().finally(() => app.quit());
    else app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && vault) createWindow();
  });
}
