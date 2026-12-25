'use strict';

class HttpTransportError extends Error {
  constructor(message, { code = null, timedOut = false } = {}) {
    super(message);
    this.name = 'HttpTransportError';
    this.code = code;
    this.timedOut = timedOut;
  }
}

function describeTransportError(error, timeoutMs) {
  const cause = error && error.cause;
  const code = String((cause && cause.code) || (error && error.code) || '');
  const name = String((error && error.name) || '');
  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'ETIMEDOUT'
  ) {
    return {
      message: `请求超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒内没有完成）。`,
      code: code || 'timeout',
      timedOut: true
    };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { message: '无法解析服务地址，请检查网络连接和 Base URL。', code, timedOut: false };
  }
  if (code === 'ECONNREFUSED') {
    return { message: '连接被拒绝，请检查接口地址或代理设置。', code, timedOut: false };
  }
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    return { message: '连接被中途重置，请稍后重试。', code, timedOut: false };
  }
  if (
    code.startsWith('CERT_') ||
    code.startsWith('ERR_TLS_') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'ERR_SSL_WRONG_VERSION_NUMBER'
  ) {
    return { message: 'TLS 证书或连接校验失败，未发送 API Key。', code, timedOut: false };
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return { message: '网络不可达，请检查本机网络或代理设置。', code, timedOut: false };
  }
  const detail = cause && cause.message ? `：${String(cause.message).slice(0, 100)}` : '';
  return { message: `网络请求失败${detail}`, code: code || null, timedOut: false };
}

/**
 * A small fetch wrapper with a hard timeout. The caller supplies fetch so
 * unit tests can use a local server or an injected stub.
 */
async function requestText(url, options = {}, { timeoutMs = 12000, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('当前运行环境没有可用的 fetch。');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: Boolean(response.ok), status: Number(response.status) || 0, text, json };
  } catch (error) {
    if (error instanceof HttpTransportError) throw error;
    const described = describeTransportError(error, timeoutMs);
    throw new HttpTransportError(described.message, described);
  } finally {
    clearTimeout(timer);
  }
}

function extractMessage(response) {
  const { text, json } = response || {};
  if (json && typeof json === 'object') {
    const error = json.error;
    if (typeof error === 'string' && error.trim()) return error.trim();
    if (error && typeof error === 'object') {
      for (const key of ['message', 'msg', 'detail', 'error_msg']) {
        if (typeof error[key] === 'string' && error[key].trim()) return error[key].trim();
      }
    }
    for (const key of ['message', 'msg', 'detail', 'error_msg', 'error_description']) {
      if (typeof json[key] === 'string' && json[key].trim()) return json[key].trim();
    }
  }
  if (typeof text === 'string' && text.trim()) {
    return text.trim().replace(/^<!DOCTYPE[\s\S]*$/i, '').slice(0, 500);
  }
  return '';
}

function statusExplanation(status) {
  if (status === 400 || status === 422) return `请求被拒绝（HTTP ${status}）。`;
  if (status === 401) return 'API Key 无效或已失效（HTTP 401）。';
  if (status === 402) return '账户余额或额度不足（HTTP 402）。';
  if (status === 403) return '系统拒绝访问（HTTP 403），Key 可能无权限或被禁用。';
  if (status === 404) return '接口或模型不存在（HTTP 404）。';
  if (status === 408) return '上游请求超时（HTTP 408）。';
  if (status === 429) return '触发限流或免费额度已用完（HTTP 429）。';
  if (status >= 500) return `上游服务异常（HTTP ${status}）。`;
  return `请求失败（HTTP ${status}）。`;
}

module.exports = {
  HttpTransportError,
  describeTransportError,
  requestText,
  extractMessage,
  statusExplanation
};
