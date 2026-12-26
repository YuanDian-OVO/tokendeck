'use strict';

const { UserError } = require('./security.cjs');

const ROUTE_PREFIX = 'combo:';
const AUTO_MODEL_ID = 'auto';
const MAX_ROUTES = 30;
const MAX_ROUTE_STEPS = 8;
const DEFAULT_ROUTE_MIN_OUTPUT_TOKENS = 512;
const MAX_ROUTE_MIN_OUTPUT_TOKENS = 8192;
const FAILOVER_HTTP_STATUSES = new Set([401, 403, 404, 408, 409, 425, 429]);

function routeAlias(name) {
  return `${ROUTE_PREFIX}${name}`;
}

function isAutoModel(model) {
  return typeof model === 'string' && model.trim().toLowerCase() === AUTO_MODEL_ID;
}

function normalizeRouteName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new UserError('请给这条路由起个名字，例如 daily。');
  if (name.length > 32) throw new UserError('路由名称最多 32 个字符。');
  if (/^combo:/i.test(name)) throw new UserError('路由名称不用填写 combo: 前缀。');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name)) {
    throw new UserError('路由名称只能包含中文或英文字母、数字、点、下划线和连字符，且需以字母或数字开头。');
  }
  return name;
}

function normalizeRouteSteps(rawSteps, keyRecords) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new UserError('至少添加一段候选线路。');
  }
  if (rawSteps.length > MAX_ROUTE_STEPS) throw new UserError(`每条路由最多 ${MAX_ROUTE_STEPS} 段候选线路。`);
  const records = Array.isArray(keyRecords) ? keyRecords : [];
  const seen = new Set();
  const steps = [];
  rawSteps.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || typeof raw.keyId !== 'string' || !raw.keyId.trim()) {
      throw new UserError(`第 ${index + 1} 段候选线路缺少密钥。`);
    }
    const record = records.find((item) => item.id === raw.keyId);
    if (!record) {
      throw new UserError(`第 ${index + 1} 段候选线路引用的密钥已经不存在，请重新选择。`);
    }
    const model = String(raw.model ?? '').trim();
    if (!model) throw new UserError(`请选择第 ${index + 1} 段候选线路要请求的模型。`);
    if (model.length > 160 || /[\u0000-\u001f\u007f]/.test(model)) {
      throw new UserError(`第 ${index + 1} 段候选线路的模型 ID 无效。`);
    }
    if (!Array.isArray(record.models) || !record.models.includes(model)) {
      throw new UserError(
        `第 ${index + 1} 段：模型 “${model}” 未登记在密钥 “${record.label}” 的模型清单里。请先在密钥工作台登记它，或改选已登记的模型。`
      );
    }
    const pair = `${record.id}\n${model}`;
    if (seen.has(pair)) throw new UserError(`第 ${index + 1} 段和前面的候选线路重复。`);
    seen.add(pair);
    steps.push({ keyId: record.id, model });
  });
  return steps;
}

function findRoute(routes, model) {
  if (typeof model !== 'string' || !model.startsWith(ROUTE_PREFIX)) return null;
  const wanted = model.slice(ROUTE_PREFIX.length).toLowerCase();
  return (Array.isArray(routes) ? routes : []).find((route) => route.name.toLowerCase() === wanted) || null;
}

/**
 * Resolve route steps against current key metadata. The order in the route is
 * the failover priority order. Disabled keys, deleted keys and models that
 * were later removed from a key are skipped; no API Key plaintext is needed.
 */
function routeCandidates(route, keyRecords) {
  if (!route || !Array.isArray(route.steps) || !Array.isArray(keyRecords)) return [];
  const records = new Map(keyRecords.map((record) => [record.id, record]));
  const candidates = [];
  for (const step of route.steps) {
    const record = records.get(step.keyId);
    if (!record || record.enabled === false) continue;
    if (!Array.isArray(record.models) || !record.models.includes(step.model)) continue;
    candidates.push({
      keyId: record.id,
      keyLabel: record.label,
      providerId: record.providerId,
      baseUrl: record.baseUrl,
      model: step.model
    });
  }
  return candidates;
}

function isFailoverStatus(status) {
  return Number.isInteger(status) && (FAILOVER_HTTP_STATUSES.has(status) || status >= 500);
}

function normalizeRouteMinOutputTokens(value) {
  if (value === undefined || value === null) return DEFAULT_ROUTE_MIN_OUTPUT_TOKENS;
  if (typeof value === 'string' && value.trim() === '') {
    throw new UserError(
      `最低输出预算必须是 0 到 ${MAX_ROUTE_MIN_OUTPUT_TOKENS} 之间的整数（0 表示不保底）。`
    );
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_ROUTE_MIN_OUTPUT_TOKENS) {
    throw new UserError(
      `最低输出预算必须是 0 到 ${MAX_ROUTE_MIN_OUTPUT_TOKENS} 之间的整数（0 表示不保底）。`
    );
  }
  return parsed;
}

module.exports = {
  ROUTE_PREFIX,
  AUTO_MODEL_ID,
  MAX_ROUTES,
  MAX_ROUTE_STEPS,
  DEFAULT_ROUTE_MIN_OUTPUT_TOKENS,
  MAX_ROUTE_MIN_OUTPUT_TOKENS,
  FAILOVER_HTTP_STATUSES,
  routeAlias,
  isAutoModel,
  normalizeRouteName,
  normalizeRouteSteps,
  findRoute,
  routeCandidates,
  isFailoverStatus,
  normalizeRouteMinOutputTokens
};
