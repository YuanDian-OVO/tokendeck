'use strict';

class UserError extends Error {
  constructor(message, code = 'user_error') {
    super(message);
    this.name = 'UserError';
    this.code = code;
  }
}

function normalizeBaseUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new UserError('请填写接口地址（Base URL）。');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new UserError('接口地址格式不正确，应为 http(s):// 开头的完整地址。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UserError('接口地址只支持 http:// 或 https://。');
  }
  if (url.username || url.password) {
    throw new UserError('接口地址不能包含用户名或密码。');
  }
  if (url.search || url.hash) {
    throw new UserError('接口地址不能带查询参数或 # 片段。');
  }
  return url.toString().replace(/\/+$/, '');
}

function normalizeApiKey(raw) {
  let text = String(raw ?? '').trim();
  if (/^bearer\s+/i.test(text)) text = text.replace(/^bearer\s+/i, '').trim();
  if (!text) throw new UserError('请填写 API Key。');
  if (/\s/.test(text)) throw new UserError('API Key 不能包含空格、制表符或换行。');
  if (text.length < 8) throw new UserError('API Key 太短，请确认是否完整复制。');
  if (text.length > 1024) throw new UserError('API Key 过长（最多 1024 个字符）。');
  return text;
}

function normalizeLabel(raw, fallback) {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const result = text || String(fallback ?? '').trim();
  if (!result) throw new UserError('请给这把密钥起个名字。');
  if (result.length > 60) throw new UserError('名称最多 60 个字符。');
  return result;
}

function normalizeModels(input) {
  let list = [];
  if (Array.isArray(input)) list = input.map((item) => String(item));
  else if (typeof input === 'string') list = input.split(/[\n,，]+/);
  const seen = new Set();
  const models = [];
  for (const raw of list) {
    const model = String(raw).trim();
    if (!model) continue;
    if (model.length > 160) throw new UserError('模型 ID 过长（最多 160 个字符）。');
    if (/[\u0000-\u001f\u007f]/.test(model)) throw new UserError('模型 ID 不能包含控制字符。');
    if (!seen.has(model)) {
      seen.add(model);
      models.push(model);
    }
  }
  if (models.length > 30) throw new UserError('每把密钥最多登记 30 个模型。');
  return models;
}

function normalizePort(raw) {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new UserError('端口应为 1024–65535 之间的整数。');
  }
  return port;
}

function maskKey(apiKey) {
  const text = String(apiKey ?? '');
  if (text.length < 8) return '••••••••';
  return `••••••••${text.slice(-4)}`;
}

function redactSecret(text, secret) {
  let result = String(text ?? '');
  const trimmed = String(secret ?? '').trim();
  if (trimmed) result = result.split(trimmed).join('[REDACTED]');
  // Also catch common token shapes if a provider echoes a slightly different form.
  result = result.replace(/\b(sk-[A-Za-z0-9_-]{3})[A-Za-z0-9_-]{8,}\b/g, '$1…[REDACTED]');
  return result;
}

function safeSnippet(text, secret, maxLength = 220) {
  const cleaned = redactSecret(text, secret)
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1))}…`;
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

module.exports = {
  UserError,
  normalizeBaseUrl,
  normalizeApiKey,
  normalizeLabel,
  normalizeModels,
  normalizePort,
  maskKey,
  redactSecret,
  safeSnippet,
  isHttpUrl
};
