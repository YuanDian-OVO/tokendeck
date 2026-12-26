'use strict';

const { normalizeApiKey, normalizeBaseUrl, safeSnippet } = require('./security.cjs');
const { requestText, extractMessage, statusExplanation, HttpTransportError } = require('./http.cjs');
const { getProvider } = require('./providers.cjs');
const { upstreamAuthHeaders } = require('./upstream-auth.cjs');

const DEFAULT_CHECK_TIMEOUT_MS = 12000;

function buildChatUrl(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

function chooseCheckModel({ model, models }) {
  const explicit = String(model ?? '').trim();
  if (explicit) return explicit;
  if (Array.isArray(models)) {
    for (const item of models) {
      const candidate = String(item ?? '').trim();
      if (candidate) return candidate;
    }
  }
  return '';
}

function classifyHttpStatus(status) {
  if (status === 401 || status === 403) return 'invalid_key';
  if (status === 402) return 'payment_required';
  if (status === 429) return 'rate_limited';
  if (status === 404) return 'model_unavailable';
  if (status === 400 || status === 422) return 'bad_request';
  if (status >= 500) return 'server';
  return 'error';
}

function failed(status, detail, extra = {}) {
  return { ok: false, status, httpStatus: null, detail, ...extra };
}

/**
 * Make one tiny real inference request to prove that the stored key works.
 * It deliberately does not fall back to GET /models: a key that can list
 * models may still be unable to complete a request.
 *
 * The caller is responsible for persisting the returned result. The raw key
 * is never echoed in `detail`.
 */
async function testConnectivity({
  apiKey,
  baseUrl,
  model,
  models,
  providerId,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_CHECK_TIMEOUT_MS
}) {
  let normalizedKey;
  let url;
  try {
    const provider = getProvider(providerId);
    if (provider && provider.keyless) {
      const optional = String(apiKey ?? '').trim();
      normalizedKey = optional ? normalizeApiKey(optional) : '';
    } else {
      normalizedKey = normalizeApiKey(apiKey);
    }
    const chosenModel = chooseCheckModel({ model, models });
    if (!chosenModel) {
      return failed(
        'not_configured',
        '没有登记模型 ID，无法发起真实推理测活。请先编辑这把密钥，填写至少一个模型。'
      );
    }
    url = buildChatUrl(baseUrl);
    const body = JSON.stringify({
      model: chosenModel,
      messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
      max_tokens: providerId === 'aihorde' ? 16 : 8,
      stream: false
    });
    const effectiveTimeoutMs =
      timeoutMs === DEFAULT_CHECK_TIMEOUT_MS && provider && provider.keyless ? 30000 : timeoutMs;
    let response;
    try {
      response = await requestText(
        url,
        {
          method: 'POST',
          headers: {
            ...upstreamAuthHeaders(providerId, normalizedKey),
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'TokenDeck/0.3.1'
          },
          body
        },
        { timeoutMs: effectiveTimeoutMs, fetchImpl }
      );
    } catch (error) {
      if (error instanceof HttpTransportError) {
        return failed('network', error.message, { model: chosenModel, providerId });
      }
      throw error;
    }

    const providerMessage = safeSnippet(extractMessage(response), normalizedKey, 200);
    const withMessage = (base) => (providerMessage ? `${base} 服务端说明：${providerMessage}` : base);

    if (response.ok) {
      if (!response.json || typeof response.json !== 'object' || Array.isArray(response.json)) {
        return failed('error', `上游返回了无法解析的非 JSON 响应（HTTP ${response.status}），未确认调用成功。`, {
          httpStatus: response.status,
          model: chosenModel,
          providerId
        });
      }
      if (response.json.error) {
        return failed('error', withMessage(`上游返回了错误对象（HTTP ${response.status}）。`), {
          httpStatus: response.status,
          model: chosenModel,
          providerId
        });
      }
      return {
        ok: true,
        status: 'ok',
        httpStatus: response.status,
        detail: `HTTP ${response.status} · 模型 ${chosenModel} 已返回有效响应。`,
        model: chosenModel,
        providerId
      };
    }

    const status = classifyHttpStatus(response.status);
    return failed(status, withMessage(statusExplanation(response.status)), {
      httpStatus: response.status,
      model: chosenModel,
      providerId
    });
  } catch (error) {
    // normalizeApiKey / normalizeBaseUrl errors land here. Keep the message
    // user-readable; callers may show it as a toast rather than history.
    return failed('not_configured', safeSnippet(error.message || '测活前检查失败。', apiKey));
  }
}

const CHECK_STATUS_LABELS = Object.freeze({
  ok: '可用',
  invalid_key: '密钥无效',
  payment_required: '余额不足',
  rate_limited: '限流或额度用尽',
  model_unavailable: '模型或接口不可用',
  bad_request: '请求参数被拒绝',
  server: '上游服务异常',
  network: '网络或服务不可达',
  not_configured: '缺少测活条件',
  error: '未确认成功'
});

module.exports = {
  DEFAULT_CHECK_TIMEOUT_MS,
  CHECK_STATUS_LABELS,
  buildChatUrl,
  chooseCheckModel,
  classifyHttpStatus,
  testConnectivity
};
