'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getProvider } = require('./providers.cjs');
const {
  AUTO_MODEL_ID,
  MAX_ROUTES,
  normalizeRouteName,
  normalizeRouteSteps,
  normalizeRouteMinOutputTokens,
  routeAlias
} = require('./routes.cjs');
const {
  UserError,
  normalizeBaseUrl,
  normalizeApiKey,
  normalizeLabel,
  normalizeModels,
  normalizePort,
  maskKey
} = require('./security.cjs');

class VaultError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VaultError';
  }
}

const DEFAULT_GATEWAY_PORT = 8787;

function defaultState() {
  return {
    version: 1,
    keys: [],
    routes: [],
    settings: {
      gateway: {
        enabled: true,
        port: DEFAULT_GATEWAY_PORT,
        token: null
      }
    }
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class VaultStore {
  constructor({ filePath, secretBox, now = () => new Date(), idFactory = () => crypto.randomUUID() }) {
    this.filePath = filePath;
    this.secretBox = secretBox;
    this.now = now;
    this.idFactory = idFactory;
    this.state = null;
  }

  _isoNow() {
    const value = this.now();
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
  }

  load() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      this.state = defaultState();
      this._ensureGatewayToken();
      this._save();
      return this;
    }

    let raw;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch (error) {
      throw new VaultError(`无法读取保险库文件：${error.message}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new VaultError(
        '保险库文件不是有效的 JSON。为避免覆盖数据，TokenDeck 没有重置它；请先备份并检查 vault.json。'
      );
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.keys) ||
      !parsed.settings ||
      typeof parsed.settings !== 'object'
    ) {
      throw new VaultError(
        '保险库文件格式不受支持。为避免覆盖数据，TokenDeck 没有改写它；请先备份并检查 vault.json。'
      );
    }

    this.state = parsed;
    this.state.settings.gateway = this.state.settings.gateway || {};
    const gateway = this.state.settings.gateway;
    if (typeof gateway.enabled !== 'boolean') gateway.enabled = true;
    if (!Number.isInteger(gateway.port)) gateway.port = DEFAULT_GATEWAY_PORT;
    if (gateway.token === undefined) gateway.token = null;
    if (typeof gateway.defaultRouteId !== 'string' || !gateway.defaultRouteId) {
      gateway.defaultRouteId = null;
    }

    for (const record of this.state.keys) {
      if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !record.secret) {
        throw new VaultError('保险库里有无法识别的密钥记录。为避免覆盖数据，TokenDeck 没有改写 vault.json。');
      }
      if (typeof record.enabled !== 'boolean') record.enabled = true;
      if (!Array.isArray(record.models)) record.models = [];
    }
    if (parsed.routes === undefined) parsed.routes = [];
    if (!Array.isArray(parsed.routes)) {
      throw new VaultError('保险库里的路由配置格式不受支持，TokenDeck 没有改写 vault.json。');
    }
    for (const route of parsed.routes) {
      if (
        !route ||
        typeof route !== 'object' ||
        typeof route.id !== 'string' ||
        typeof route.name !== 'string' ||
        !Array.isArray(route.steps)
      ) {
        throw new VaultError('保险库里有无法识别的路由配置，TokenDeck 没有改写 vault.json。');
      }
      if (typeof route.enabled !== 'boolean') route.enabled = true;
      if (typeof route.compressOnFailover !== 'boolean') route.compressOnFailover = true;
      route.minOutputTokens = normalizeRouteMinOutputTokens(route.minOutputTokens);
    }
    if (gateway.defaultRouteId && !this.state.routes.some((route) => route.id === gateway.defaultRouteId)) {
      gateway.defaultRouteId = null;
    }
    const hadToken = Boolean(gateway.token);
    this._ensureGatewayToken();
    if (!hadToken) this._save();
    return this;
  }

  _ensureState() {
    if (!this.state) throw new VaultError('保险库尚未加载。');
  }

  _ensureGatewayToken() {
    const gateway = this.state.settings.gateway;
    if (gateway.token) return;
    const token = this._newGatewayToken();
    gateway.token = this.secretBox.encrypt(token);
  }

  _newGatewayToken() {
    return `td_${crypto.randomBytes(24).toString('base64url')}`;
  }

  _save() {
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.renameSync(tempPath, this.filePath);
      } catch (error) {
        // Windows can refuse to rename over a file that another handle has open.
        // Fall back to replace-in-place after closing the temp file.
        if (fs.existsSync(this.filePath)) fs.rmSync(this.filePath, { force: true });
        fs.renameSync(tempPath, this.filePath);
      }
    } catch (error) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // best-effort cleanup only
      }
      throw new VaultError(`保存保险库失败：${error.message}`);
    }
  }

  _find(id) {
    const record = this.state.keys.find((item) => item.id === id);
    if (!record) throw new UserError('找不到这把密钥，它可能已经被删除。');
    return record;
  }

  _decryptRecord(record) {
    return this.secretBox.decrypt(record.secret);
  }

  _recordOrDefault(data) {
    const provider = getProvider(data.providerId);
    if (!provider) throw new UserError('未知的服务商预设。');
    const baseUrl = normalizeBaseUrl(data.baseUrl || provider.baseUrl);
    const label = normalizeLabel(data.label, provider.shortName);
    const rawApiKey = String(data.apiKey ?? '').trim();
    const apiKey = provider.keyless ? (rawApiKey ? normalizeApiKey(rawApiKey) : '') : normalizeApiKey(rawApiKey);
    let models = normalizeModels(data.models);
    if (!models.length && provider.defaultModels.length) models = [...provider.defaultModels];
    return { provider, baseUrl, label, apiKey, models };
  }

  hasDuplicateSecret({ providerId, baseUrl, apiKey, ignoreId = null }) {
    for (const record of this.state.keys) {
      if (record.id === ignoreId) continue;
      if (record.providerId !== providerId || record.baseUrl !== baseUrl) continue;
      try {
        if (this._decryptRecord(record) === apiKey) return true;
      } catch {
        // An unreadable record is not a duplicate match.
      }
    }
    return false;
  }

  listKeyRecords() {
    this._ensureState();
    return clone(this.state.keys);
  }

  getKeyRecord(id) {
    this._ensureState();
    return clone(this._find(id));
  }

  getKeySecret(id) {
    this._ensureState();
    return this._decryptRecord(this._find(id));
  }

  /**
   * Renderer-safe metadata: never includes secret plaintext or the ciphertext
   * envelope. The last four characters are only an identifier hint.
   */
  listKeyViews() {
    this._ensureState();
    return this.state.keys.map((record) => {
      let maskedKey = '••••••••';
      let unreadable = false;
      let anonymous = false;
      const provider = getProvider(record.providerId);
      try {
        const plaintext = this._decryptRecord(record);
        if (provider && provider.keyless && !plaintext) {
          maskedKey = '免登录';
          anonymous = true;
        } else {
          maskedKey = maskKey(plaintext);
        }
      } catch {
        unreadable = true;
      }
      return {
        id: record.id,
        providerId: record.providerId,
        label: record.label,
        baseUrl: record.baseUrl,
        models: [...record.models],
        enabled: record.enabled !== false,
        maskedKey,
        unreadable,
        keyless: Boolean(provider && provider.keyless),
        anonymous,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        lastCheck: record.lastCheck || null,
        lastQuota: record.lastQuota || null
      };
    });
  }

  addKey(input) {
    this._ensureState();
    if (this.state.keys.length >= 100) throw new UserError('最多登记 100 把密钥。');
    const { provider, baseUrl, label, apiKey, models } = this._recordOrDefault(input);
    if (!this.secretBox.isAvailable()) {
      throw new UserError('当前无法使用 Windows DPAPI，TokenDeck 不会以明文保存密钥。');
    }
    if (this.hasDuplicateSecret({ providerId: provider.id, baseUrl, apiKey })) {
      throw new UserError(
        provider.keyless && !apiKey
          ? '这个免登录入口已经登记在相同服务商与地址下。'
          : '这把 API Key 已经登记在同一个服务商与地址下。'
      );
    }
    this._checkModelsAgainstRoutes(models);
    const now = this._isoNow();
    let envelope;
    try {
      envelope = this.secretBox.encrypt(apiKey);
    } catch (error) {
      throw new UserError(`加密失败，密钥没有保存：${error.message}`);
    }
    const record = {
      id: this.idFactory(),
      providerId: provider.id,
      label,
      baseUrl,
      models,
      secret: envelope,
      enabled: input.enabled !== false,
      createdAt: now,
      updatedAt: now,
      lastCheck: null,
      lastQuota: null
    };
    this.state.keys.push(record);
    this._save();
    return clone(record);
  }

  updateKey(id, patch = {}) {
    this._ensureState();
    const record = this._find(id);
    const oldSnapshot = {
      providerId: record.providerId,
      baseUrl: record.baseUrl
    };

    let provider = getProvider(record.providerId);
    let nextProviderId = record.providerId;
    if (patch.providerId !== undefined && patch.providerId !== record.providerId) {
      provider = getProvider(patch.providerId);
      if (!provider) throw new UserError('未知的服务商预设。');
      nextProviderId = patch.providerId;
    }

    let nextBaseUrl = record.baseUrl;
    if (patch.baseUrl !== undefined) {
      const requested = String(patch.baseUrl).trim();
      if (!requested) {
        if (!provider.baseUrl) throw new UserError('请填写接口地址（Base URL）。');
        nextBaseUrl = normalizeBaseUrl(provider.baseUrl);
      } else {
        nextBaseUrl = normalizeBaseUrl(requested);
      }
    }

    let nextLabel = record.label;
    if (patch.label !== undefined) nextLabel = normalizeLabel(patch.label, provider.shortName);

    let nextModels = record.models;
    if (patch.models !== undefined) nextModels = normalizeModels(patch.models);
    if (patch.models !== undefined) this._checkModelsAgainstRoutes(nextModels);

    const previousProvider = getProvider(record.providerId);
    const suppliedKey = patch.apiKey === undefined ? '' : String(patch.apiKey).trim();
    let currentPlaintext = null;
    try {
      currentPlaintext = this._decryptRecord(record);
    } catch {
      currentPlaintext = null;
    }
    let secretChanged = false;
    let nextEnvelope = record.secret;
    let nextPlaintext = currentPlaintext;
    if (suppliedKey !== '') {
      const apiKey = normalizeApiKey(suppliedKey);
      try {
        nextEnvelope = this.secretBox.encrypt(apiKey);
      } catch (error) {
        throw new UserError(`加密失败，密钥没有保存：${error.message}`);
      }
      secretChanged = true;
      nextPlaintext = apiKey;
    } else if (provider.keyless && (nextProviderId !== record.providerId || currentPlaintext === null)) {
      // Switching to a keyless preset with an empty field means using its
      // anonymous entry; never carry a previous provider's credential over.
      try {
        nextEnvelope = this.secretBox.encrypt('');
      } catch (error) {
        throw new UserError(`保持匿名入口失败：${error.message}`);
      }
      secretChanged = true;
      nextPlaintext = '';
    } else if (!provider.keyless && previousProvider?.keyless && (!currentPlaintext || !suppliedKey)) {
      throw new UserError('这个服务商需要 API Key，请填写后再保存。');
    }

    const connectionChanged =
      nextProviderId !== oldSnapshot.providerId ||
      nextBaseUrl !== oldSnapshot.baseUrl ||
      secretChanged;

    if (connectionChanged && nextPlaintext !== null) {
      // Reject an exact duplicate credential (including the empty anonymous
      // credential) under the resulting provider/base pair.
      if (
        this.hasDuplicateSecret({
          providerId: nextProviderId,
          baseUrl: nextBaseUrl,
          apiKey: nextPlaintext,
          ignoreId: id
        })
      ) {
        throw new UserError(
          provider.keyless && !nextPlaintext
            ? '这个免登录入口已经登记在相同服务商与地址下。'
            : '这把 API Key 已经登记在同一个服务商与地址下。'
        );
      }
    }

    record.providerId = nextProviderId;
    record.baseUrl = nextBaseUrl;
    record.label = nextLabel;
    record.models = nextModels;
    record.secret = nextEnvelope;
    if (patch.enabled !== undefined) record.enabled = Boolean(patch.enabled);
    record.updatedAt = this._isoNow();
    if (connectionChanged) {
      record.lastCheck = null;
      record.lastQuota = null;
    }
    this._save();
    return clone(record);
  }

  removeKey(id) {
    this._ensureState();
    const index = this.state.keys.findIndex((item) => item.id === id);
    if (index < 0) throw new UserError('找不到这把密钥，它可能已经被删除。');
    const [removed] = this.state.keys.splice(index, 1);
    this._save();
    return removed.id;
  }

  clearKeys() {
    this._ensureState();
    const count = this.state.keys.length;
    this.state.keys = [];
    this._save();
    return count;
  }

  updateKeyCheck(id, result) {
    this._ensureState();
    const record = this._find(id);
    record.lastCheck = { ...result, checkedAt: this._isoNow() };
    record.updatedAt = record.lastCheck.checkedAt;
    this._save();
    return clone(record);
  }

  updateKeyQuota(id, result) {
    this._ensureState();
    const record = this._find(id);
    record.lastQuota = { ...result, checkedAt: this._isoNow() };
    record.updatedAt = record.lastQuota.checkedAt;
    this._save();
    return clone(record);
  }

  setKeyEnabled(id, enabled) {
    this._ensureState();
    const record = this._find(id);
    record.enabled = Boolean(enabled);
    record.updatedAt = this._isoNow();
    this._save();
    return clone(record);
  }

  listRouteRecords() {
    this._ensureState();
    return clone(this.state.routes || []);
  }

  _checkRouteName(name, ignoreId = null) {
    const wanted = routeAlias(name).toLowerCase();
    for (const route of this.state.routes || []) {
      if (route.id !== ignoreId && route.name.toLowerCase() === name.toLowerCase()) {
        throw new UserError(`路由 “${routeAlias(name)}” 已经存在，请换一个名称。`);
      }
    }
    for (const key of this.state.keys) {
      for (const model of key.models || []) {
        if (model.toLowerCase() === wanted) {
          throw new UserError(`密钥 “${key.label}” 已登记同名模型 “${routeAlias(name)}”，请换一个路由名称。`);
        }
      }
    }
  }

  _checkModelsAgainstRoutes(models) {
    const reserved = new Set(
      (this.state.routes || []).map((route) => routeAlias(route.name).toLowerCase())
    );
    for (const model of models || []) {
      if (String(model).toLowerCase() === AUTO_MODEL_ID) {
        throw new UserError('模型名 “auto” 已保留给默认组合路由，请给这个直连模型换一个别名或不要登记它。');
      }
      if (reserved.has(String(model).toLowerCase())) {
        throw new UserError(`模型 “${model}” 与已有路由同名，请改个模型名或先删除同名路由。`);
      }
    }
  }

  addRoute(input = {}) {
    this._ensureState();
    if ((this.state.routes || []).length >= MAX_ROUTES) throw new UserError(`最多创建 ${MAX_ROUTES} 条路由。`);
    const name = normalizeRouteName(input.name);
    this._checkRouteName(name);
    const steps = normalizeRouteSteps(input.steps, this.state.keys);
    const now = this._isoNow();
    const route = {
      id: this.idFactory(),
      name,
      steps,
      enabled: input.enabled !== false,
      compressOnFailover: input.compressOnFailover !== false,
      minOutputTokens: normalizeRouteMinOutputTokens(input.minOutputTokens),
      createdAt: now,
      updatedAt: now
    };
    this.state.routes.push(route);
    this._save();
    return clone(route);
  }

  updateRoute(id, patch = {}) {
    this._ensureState();
    const route = this.state.routes.find((item) => item.id === id);
    if (!route) throw new UserError('找不到这条路由，它可能已经被删除。');
    const name = patch.name === undefined ? route.name : normalizeRouteName(patch.name);
    this._checkRouteName(name, id);
    const steps = normalizeRouteSteps(patch.steps === undefined ? route.steps : patch.steps, this.state.keys);
    route.name = name;
    route.steps = steps;
    if (patch.enabled !== undefined) route.enabled = Boolean(patch.enabled);
    if (patch.compressOnFailover !== undefined) {
      route.compressOnFailover = patch.compressOnFailover !== false;
    }
    if (patch.minOutputTokens !== undefined) {
      route.minOutputTokens = normalizeRouteMinOutputTokens(patch.minOutputTokens);
    }
    route.updatedAt = this._isoNow();
    this._save();
    return clone(route);
  }

  setRouteEnabled(id, enabled) {
    this._ensureState();
    const route = this.state.routes.find((item) => item.id === id);
    if (!route) throw new UserError('找不到这条路由，它可能已经被删除。');
    route.enabled = Boolean(enabled);
    route.updatedAt = this._isoNow();
    this._save();
    return clone(route);
  }

  removeRoute(id) {
    this._ensureState();
    const index = this.state.routes.findIndex((item) => item.id === id);
    if (index < 0) throw new UserError('找不到这条路由，它可能已经被删除。');
    const [removed] = this.state.routes.splice(index, 1);
    if (this.state.settings.gateway.defaultRouteId === id) {
      this.state.settings.gateway.defaultRouteId = null;
    }
    this._save();
    return removed.id;
  }

  getDefaultRouteId() {
    this._ensureState();
    const id = this.state.settings.gateway.defaultRouteId;
    if (typeof id !== 'string') return null;
    return (this.state.routes || []).some((route) => route.id === id) ? id : null;
  }

  setDefaultRouteId(id) {
    this._ensureState();
    const gateway = this.state.settings.gateway;
    if (id === null || id === undefined || id === '') {
      gateway.defaultRouteId = null;
      this._save();
      return null;
    }
    if (typeof id !== 'string') throw new UserError('默认路由 ID 无效。');
    const route = (this.state.routes || []).find((item) => item.id === id);
    if (!route) throw new UserError('找不到要设为默认的路由，它可能已经被删除。');
    if (route.enabled === false) throw new UserError('请先启用这条路由，再把它设为 auto 默认路由。');
    gateway.defaultRouteId = route.id;
    this._save();
    return route.id;
  }

  getGatewayEnabled() {
    this._ensureState();
    return this.state.settings.gateway.enabled !== false;
  }

  setGatewayEnabled(enabled) {
    this._ensureState();
    this.state.settings.gateway.enabled = Boolean(enabled);
    this._save();
  }

  getGatewayPort() {
    this._ensureState();
    return this.state.settings.gateway.port || DEFAULT_GATEWAY_PORT;
  }

  setGatewayPort(port) {
    this._ensureState();
    this.state.settings.gateway.port = normalizePort(port);
    this._save();
  }

  getGatewayToken() {
    this._ensureState();
    const gateway = this.state.settings.gateway;
    if (!gateway.token) {
      this._ensureGatewayToken();
      this._save();
    }
    try {
      return this.secretBox.decrypt(gateway.token);
    } catch {
      // The old token can no longer be decrypted (for example after a Windows
      // profile or machine change). Rotate it rather than leaving a dead value.
      return this.rotateGatewayToken();
    }
  }

  rotateGatewayToken() {
    this._ensureState();
    const token = this._newGatewayToken();
    this.state.settings.gateway.token = this.secretBox.encrypt(token);
    this._save();
    return token;
  }
}

module.exports = { VaultStore, VaultError, DEFAULT_GATEWAY_PORT, defaultState };
