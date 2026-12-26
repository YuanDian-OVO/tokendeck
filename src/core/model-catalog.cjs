'use strict';

const { requestText, HttpTransportError, extractMessage } = require('./http.cjs');
const { UserError } = require('./security.cjs');

const MODEL_CATALOG_TTL_MS = 5 * 60 * 1000;
const MODEL_CATALOG_TIMEOUT_MS = 30000;
const MAX_CATALOG_MODELS = 80;

const SUPPORTED_CATALOGS = Object.freeze({
  kilo: Object.freeze({
    kind: 'kilo-free',
    url: 'https://api.kilo.ai/api/gateway/v1/models',
    parse: parseKiloFreeModels
  })
});

function positiveInteger(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.floor(number);
}

function cleanName(value, fallback, maxLength = 160) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (text || fallback || '').slice(0, maxLength);
}

/**
 * Keep the display metadata useful for choosing a model, but make a narrow,
 * validated copy. This catalog is untrusted remote input and is never allowed
 * to inject credentials, URLs, or control characters into the renderer.
 */
function parseKiloFreeModels(payload) {
  const rows = payload && Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload) ? payload : [];
  const models = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || row.isFree !== true) continue;
    if (typeof row.id !== 'string') continue;
    const id = row.id.trim();
    if (!id || id.length > 160 || /[\u0000-\u001f\u007f]/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const modalities = [];
    const rawModalities = row.architecture && row.architecture.input_modalities;
    if (Array.isArray(rawModalities)) {
      for (const raw of rawModalities) {
        const modality = cleanName(raw, '', 32).toLowerCase();
        if (modality && !modalities.includes(modality)) modalities.push(modality);
      }
    }
    models.push({
      id,
      name: cleanName(row.name, id),
      contextLength: positiveInteger(row.context_length),
      maxOutputTokens: positiveInteger(row.top_provider && row.top_provider.max_completion_tokens),
      inputModalities: modalities,
      supportsTools: Array.isArray(row.supported_parameters) && row.supported_parameters.includes('tools'),
      mayTrainOnPrompts: row.mayTrainOnYourPrompts === true
    });
    if (models.length >= MAX_CATALOG_MODELS) break;
  }
  return models;
}

function catalogView(entry, { cached = false, stale = false, warning = '' } = {}) {
  return {
    providerId: entry.providerId,
    models: entry.models.map((model) => ({
      ...model,
      inputModalities: [...model.inputModalities]
    })),
    fetchedAt: entry.fetchedAt,
    sourceUrl: entry.sourceUrl,
    cached,
    stale,
    ...(warning ? { warning } : {})
  };
}

class ModelCatalog {
  constructor({
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    ttlMs = MODEL_CATALOG_TTL_MS,
    timeoutMs = MODEL_CATALOG_TIMEOUT_MS
  } = {}) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.ttlMs = ttlMs;
    this.timeoutMs = timeoutMs;
    this._cache = new Map();
    this._inFlight = new Map();
  }

  outputLimit(providerId, modelId) {
    const entry = this._cache.get(providerId);
    if (!entry) return null;
    const model = entry.models.find((item) => item.id === modelId);
    return model && model.maxOutputTokens ? model.maxOutputTokens : null;
  }

  async discover(providerId) {
    const source = SUPPORTED_CATALOGS[providerId];
    if (!source) throw new UserError('这个服务商暂不支持在线同步免费模型。');
    const cached = this._cache.get(providerId);
    if (cached && this.now() - cached.fetchedAt < this.ttlMs) {
      return catalogView(cached, { cached: true });
    }
    if (this._inFlight.has(providerId)) return this._inFlight.get(providerId);
    const pending = this._refresh(providerId, source, cached)
      .finally(() => {
        if (this._inFlight.get(providerId) === pending) this._inFlight.delete(providerId);
      });
    this._inFlight.set(providerId, pending);
    return pending;
  }

  async _refresh(providerId, source, cached) {
    try {
      const response = await requestText(
        source.url,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'TokenDeck/model-catalog'
          }
        },
        { timeoutMs: this.timeoutMs, fetchImpl: this.fetchImpl }
      );
      if (!response.ok) {
        const detail = extractMessage(response);
        throw new Error(
          `公开目录返回 HTTP ${response.status || '错误'}${detail ? `：${detail.slice(0, 180)}` : '。'}`
        );
      }
      const models = source.parse(response.json);
      if (!models.length) throw new Error('公开目录没有返回标记为免费的模型。');
      const entry = {
        providerId,
        models,
        fetchedAt: this.now(),
        sourceUrl: source.url
      };
      this._cache.set(providerId, entry);
      return catalogView(entry);
    } catch (error) {
      if (cached) {
        const reason = error instanceof HttpTransportError || error instanceof Error
          ? error.message
          : '网络请求失败。';
        return catalogView(cached, {
          cached: true,
          stale: true,
          warning: `在线同步失败，正在使用上次的目录：${reason}`
        });
      }
      if (error instanceof UserError) throw error;
      const message = error instanceof Error && error.message ? error.message : '网络请求失败。';
      throw new UserError(`暂无法同步 Kilo 免费模型：${message}`);
    }
  }
}

module.exports = {
  MODEL_CATALOG_TTL_MS,
  MODEL_CATALOG_TIMEOUT_MS,
  MAX_CATALOG_MODELS,
  SUPPORTED_CATALOGS,
  ModelCatalog,
  parseKiloFreeModels
};
