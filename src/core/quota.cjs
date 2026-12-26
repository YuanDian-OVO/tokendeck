'use strict';

const { normalizeApiKey, normalizeBaseUrl, safeSnippet } = require('./security.cjs');
const { requestText, extractMessage, statusExplanation, HttpTransportError } = require('./http.cjs');

const DEFAULT_QUOTA_TIMEOUT_MS = 10000;

/**
 * Quota adapters only use documented, official GET endpoints. A provider
 * without an adapter must show “无法获取” rather than an invented value.
 * Amount fields are kept as strings from the provider; we do not round or
 * convert currencies.
 */
function asAmount(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const text = String(value).trim();
  return text === '' ? null : text;
}

function money(amount, currency) {
  if (amount === null || amount === undefined) return '—';
  const currencyText = currency ? `${currency} ` : '';
  return `${currencyText}${amount}`;
}

function appendApiPath(baseUrl, suffix) {
  const base = normalizeBaseUrl(baseUrl);
  return `${base}/${String(suffix).replace(/^\/+/, '')}`;
}

function buildQuotaUrl(providerId, baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  if (providerId === 'deepseek') return new URL('/user/balance', base).toString();
  if (providerId === 'moonshot') return appendApiPath(base, 'users/me/balance');
  if (providerId === 'siliconflow') return appendApiPath(base, 'user/info');
  if (providerId === 'openrouter') return appendApiPath(base, 'credits');
  return null;
}

function inferCurrency(providerId, baseUrl) {
  if (providerId === 'moonshot') return 'CNY';
  if (providerId === 'siliconflow') {
    try {
      return new URL(baseUrl).hostname.endsWith('siliconflow.com') ? 'USD' : 'CNY';
    } catch {
      return 'CNY';
    }
  }
  return null;
}

function fail(providerId, message, extra = {}) {
  return { ok: false, supported: true, providerId, message, ...extra };
}

function parseDeepSeek(json, providerId) {
  const infos = json && Array.isArray(json.balance_infos) ? json.balance_infos : null;
  if (!infos) return fail(providerId, '余额接口返回的字段与文档不一致，未展示推测值。');
  const entries = infos.map((info) => ({
    currency: asAmount(info.currency) || '',
    total: asAmount(info.total_balance),
    granted: asAmount(info.granted_balance),
    toppedUp: asAmount(info.topped_up_balance)
  }));
  if (!entries.length) {
    return {
      ok: true,
      supported: true,
      providerId,
      summary: '未返回余额条目',
      items: [],
      note: json.is_available === false ? '接口标记当前账户不可用于 API 调用。' : '接口没有返回各币种余额。',
      rawFlags: { isAvailable: json.is_available }
    };
  }
  const summary = entries
    .map((entry) => money(entry.total, entry.currency || '余额'))
    .join(' · ');
  const items = [];
  for (const entry of entries) {
    const prefix = entry.currency ? `${entry.currency} ` : '';
    items.push({ label: `${prefix}总余额（含赠金）`, value: entry.total ?? '—' });
    items.push({ label: `${prefix}未过期赠金`, value: entry.granted ?? '—' });
    items.push({ label: `${prefix}充值余额`, value: entry.toppedUp ?? '—' });
  }
  const noteParts = [];
  if (json.is_available === false) noteParts.push('接口标记当前账户余额不足以调用 API。');
  if (entries.some((entry) => entry.total === null)) noteParts.push('部分币种没有总余额字段。');
  return {
    ok: true,
    supported: true,
    providerId,
    summary,
    items,
    note: noteParts.join(' '),
    rawFlags: { isAvailable: json.is_available }
  };
}

function parseMoonshot(json, providerId) {
  if (!json || json.status === false) return fail(providerId, '余额接口返回失败状态。');
  const data = json.data;
  if (!data || typeof data !== 'object') return fail(providerId, '余额接口返回的字段与文档不一致，未展示推测值。');
  const available = asAmount(data.available_balance);
  const voucher = asAmount(data.voucher_balance);
  const cash = asAmount(data.cash_balance);
  if (available === null && voucher === null && cash === null) {
    return fail(providerId, '余额接口没有返回可识别的余额字段。');
  }
  return {
    ok: true,
    supported: true,
    providerId,
    summary: money(available, 'CNY'),
    items: [
      { label: '可用余额', value: available ?? '—' },
      { label: '代金券余额', value: voucher ?? '—' },
      { label: '现金余额', value: cash ?? '—' }
    ],
    note: available === '0' || available === '0.0' || available === '0.00' ? '可用余额不大于 0，无法调用推理 API。' : ''
  };
}

function parseSiliconFlow(json, providerId, currency) {
  if (!json || json.status === false || (json.code !== undefined && json.code !== 20000 && json.code !== 0)) {
    const message = json && (json.message || json.msg) ? String(json.message || json.msg) : '';
    return fail(providerId, message ? `余额接口返回失败：${message}` : '余额接口返回失败状态。');
  }
  const data = json.data;
  if (!data || typeof data !== 'object') return fail(providerId, '余额接口返回的字段与文档不一致，未展示推测值。');
  const total = asAmount(data.totalBalance);
  const balance = asAmount(data.balance);
  const charge = asAmount(data.chargeBalance);
  if (total === null && balance === null && charge === null) {
    return fail(providerId, '余额接口没有返回可识别的余额字段。');
  }
  const note = data.status && data.status !== 'normal' ? `账户状态：${String(data.status)}。` : '';
  return {
    ok: true,
    supported: true,
    providerId,
    summary: money(total ?? balance, currency),
    items: [
      { label: '总余额（totalBalance）', value: total ?? '—' },
      { label: '余额（balance）', value: balance ?? '—' },
      { label: '充值余额（chargeBalance）', value: charge ?? '—' }
    ],
    note
  };
}

function parseOpenRouter(json, providerId) {
  const data = json && json.data;
  if (!data || typeof data !== 'object') return fail(providerId, 'Credits 接口返回的字段与文档不一致，未展示推测值。');
  const totalCredits = asAmount(data.total_credits);
  const totalUsage = asAmount(data.total_usage);
  if (totalCredits === null || totalUsage === null) {
    return fail(providerId, 'Credits 接口没有返回 total_credits / total_usage。');
  }
  const totalNumber = Number(totalCredits);
  const usageNumber = Number(totalUsage);
  if (!Number.isFinite(totalNumber) || !Number.isFinite(usageNumber)) {
    return fail(providerId, 'Credits 接口返回了无法计算的数值。');
  }
  const remaining = (totalNumber - usageNumber).toFixed(6).replace(/\.?0+$/, '');
  return {
    ok: true,
    supported: true,
    providerId,
    summary: money(remaining, 'USD'),
    items: [
      { label: '累计购买 Credits', value: totalCredits },
      { label: '累计使用 Credits', value: totalUsage },
      { label: '按两者之差计算的剩余', value: remaining }
    ],
    note: '按接口返回的 total_credits − total_usage 计算；不代表赠送额度或实时计费状态。'
  };
}

function parseQuota(providerId, json, baseUrl) {
  if (providerId === 'deepseek') return parseDeepSeek(json, providerId);
  if (providerId === 'moonshot') return parseMoonshot(json, providerId);
  if (providerId === 'siliconflow') return parseSiliconFlow(json, providerId, inferCurrency(providerId, baseUrl));
  if (providerId === 'openrouter') return parseOpenRouter(json, providerId);
  return {
    ok: false,
    supported: false,
    providerId,
    message: '该服务商暂未接入统一的余额查询适配器。'
  };
}

async function queryQuota({
  providerId,
  apiKey,
  baseUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_QUOTA_TIMEOUT_MS
}) {
  let normalizedKey;
  let url;
  try {
    normalizedKey = normalizeApiKey(apiKey);
    url = buildQuotaUrl(providerId, baseUrl);
  } catch (error) {
    return fail(providerId, error.message || '查询前检查失败。');
  }
  if (!url) {
    return {
      ok: false,
      supported: false,
      providerId,
      message: '该服务商暂未接入统一的余额查询适配器。'
    };
  }

  let response;
  try {
    response = await requestText(
      url,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${normalizedKey}`,
          Accept: 'application/json',
            'User-Agent': 'TokenDeck/0.2.0'
        }
      },
      { timeoutMs, fetchImpl }
    );
  } catch (error) {
    if (error instanceof HttpTransportError) return fail(providerId, error.message);
    throw error;
  }

  if (!response.ok) {
    const providerMessage = safeSnippet(extractMessage(response), normalizedKey, 180);
    const base = statusExplanation(response.status);
    return fail(providerId, providerMessage ? `${base} 服务端说明：${providerMessage}` : base, {
      httpStatus: response.status
    });
  }
  if (!response.json || typeof response.json !== 'object') {
    return fail(providerId, `余额接口返回了无法解析的响应（HTTP ${response.status}）。`, {
      httpStatus: response.status
    });
  }
  const parsed = parseQuota(providerId, response.json, baseUrl);
  return { ...parsed, httpStatus: response.status };
}

module.exports = {
  DEFAULT_QUOTA_TIMEOUT_MS,
  asAmount,
  money,
  buildQuotaUrl,
  inferCurrency,
  parseQuota,
  queryQuota
};
