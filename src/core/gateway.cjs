'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { safeSnippet, redactSecret } = require('./security.cjs');
const { buildChatUrl } = require('./connectivity.cjs');
const { HttpTransportError } = require('./http.cjs');
const { upstreamAuthHeaders } = require('./upstream-auth.cjs');
const { getProvider } = require('./providers.cjs');
const { version: GATEWAY_VERSION } = require('../../package.json');
const { compressMessagesForFailover, contextLengthError } = require('./context-compression.cjs');
const {
  AUTO_MODEL_ID,
  ROUTE_PREFIX,
  DEFAULT_ROUTE_MIN_OUTPUT_TOKENS,
  routeAlias,
  isAutoModel,
  findRoute,
  routeCandidates,
  isFailoverStatus
} = require('./routes.cjs');

const GATEWAY_HOST = '127.0.0.1';
const GATEWAY_MAX_BODY_BYTES = 1024 * 1024;
const GATEWAY_HEADER_TIMEOUT_MS = 180000;
const GATEWAY_FAILOVER_COOLDOWN_MS = 30000;
const GATEWAY_USER_AGENT = `TokenDeck/${GATEWAY_VERSION}`;

function adaptRequestBodyForProvider(body, providerId, modelOutputLimit = null) {
  const provider = getProvider(providerId);
  const providerLimit = Number(provider && provider.maxCompletionTokens);
  const modelLimit = Number(modelOutputLimit);
  const valid = [];
  if (Number.isFinite(providerLimit) && providerLimit > 0) valid.push(providerLimit);
  if (Number.isFinite(modelLimit) && modelLimit > 0) valid.push(modelLimit);
  const limit = valid.length ? Math.min(...valid) : NaN;
  if (!Number.isFinite(limit) || limit <= 0) return body;
  const next = { ...body };
  let changed = false;
  for (const field of ['max_completion_tokens', 'max_tokens']) {
    if (Number.isFinite(body[field]) && body[field] > limit) {
      next[field] = limit;
      changed = true;
    }
  }
  return changed ? next : body;
}

/**
 * Routed requests may opt into a minimum output budget. A reasoning model can
 * spend a tiny caller-provided `max_tokens` entirely on hidden reasoning and
 * return an otherwise successful (but empty) answer. Raise an existing limit,
 * or add the modern OpenAI field when the caller did not send a limit at all.
 * The provider/model ceiling is still enforced afterwards by
 * adaptRequestBodyForProvider().
 */
function applyRouteMinOutputTokens(body, minOutputTokens) {
  const floor = Number(minOutputTokens);
  if (!Number.isFinite(floor) || floor <= 0) return body;
  const next = { ...body };
  let changed = false;
  for (const field of ['max_completion_tokens', 'max_tokens']) {
    if (Number.isFinite(body[field]) && body[field] < floor) {
      next[field] = floor;
      changed = true;
    }
  }
  if (!Number.isFinite(body.max_completion_tokens) && !Number.isFinite(body.max_tokens)) {
    next.max_completion_tokens = floor;
    changed = true;
  }
  return changed ? next : body;
}

function nonEmptyStructuredValue(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === 'object' && Object.keys(value).length > 0);
}

function contentHasVisibleAnswer(content) {
  if (typeof content === 'string') return content.trim().length > 0;
  if (!Array.isArray(content)) return false;
  return content.some((part) => {
    if (typeof part === 'string') return part.trim().length > 0;
    if (!part || typeof part !== 'object') return false;
    if (typeof part.text === 'string') return part.text.trim().length > 0;
    return Boolean(part.image_url || part.audio || part.output_audio || part.source);
  });
}

/**
 * A non-streaming chat completion is only useful if it contains visible answer
 * text or a tool/function call. In particular, reasoning_content and a
 * non-null finish_reason are not an answer.
 */
function emptyCompletionReason(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return '上游返回了无法解析的非流式响应。';
  }
  if (!Array.isArray(json.choices)) {
    return '上游返回的非流式响应缺少 choices。';
  }
  for (const choice of json.choices) {
    if (!choice || typeof choice !== 'object') continue;
    if (typeof choice.text === 'string' && choice.text.trim().length > 0) return null;
    const message = choice.message;
    if (message && typeof message === 'object') {
      if (contentHasVisibleAnswer(message.content)) return null;
      for (const field of ['tool_calls', 'function_call', 'audio', 'refusal']) {
        if (nonEmptyStructuredValue(message[field])) return null;
      }
    }
  }
  const finishReason = json.choices
    .map((choice) => (choice && typeof choice.finish_reason === 'string' ? choice.finish_reason : ''))
    .find(Boolean);
  if (finishReason === 'length') {
    return '上游返回了空回答（finish_reason=length）；输出预算可能被推理内容耗尽。';
  }
  if (finishReason) {
    return `上游返回了空回答（finish_reason=${finishReason}）；没有正文或工具调用。`;
  }
  return '上游返回了空回答：没有正文或工具调用。';
}

class GatewayHttpError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.name = 'GatewayHttpError';
    this.status = status;
    this.code = code;
  }
}

function openAiErrorBody(message, type = 'invalid_request_error', code = null) {
  return { error: { message, type, code: code || null, param: null } };
}

function writeJson(res, status, payload) {
  if (res.writableEnded) return;
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

function writeError(res, status, message, type = 'invalid_request_error', code = null) {
  writeJson(res, status, openAiErrorBody(message, type, code));
}

function tokenMatches(expected, supplied) {
  const a = Buffer.from(String(expected || ''), 'utf8');
  const b = Buffer.from(String(supplied || ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseBearer(headerValue) {
  const header = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof header !== 'string') return '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

function readRequestBody(req, limit = GATEWAY_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        fail(new GatewayHttpError(413, '请求体过大（上限 1 MB）。', 'request_too_large'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new GatewayHttpError(400, '客户端中断了请求。', 'request_aborted')));
  });
}

function extractUsage(json) {
  if (!json || typeof json !== 'object') return null;
  const usage = json.usage;
  if (!usage || typeof usage !== 'object') return null;
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens);
  const completion = Number(usage.completion_tokens ?? usage.output_tokens);
  const total = Number(usage.total_tokens);
  return {
    promptTokens: Number.isFinite(prompt) ? prompt : null,
    completionTokens: Number.isFinite(completion) ? completion : null,
    totalTokens: Number.isFinite(total)
      ? total
      : Number.isFinite(prompt) || Number.isFinite(completion)
        ? (Number.isFinite(prompt) ? prompt : 0) + (Number.isFinite(completion) ? completion : 0)
        : null
  };
}

function collectStreamUsage(streamState, decodedChunk) {
  streamState.buffer += decodedChunk;
  const lines = streamState.buffer.split(/\r?\n/);
  streamState.buffer = lines.pop() || '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload);
      const usage = extractUsage(parsed);
      if (usage) streamState.usage = usage;
    } catch {
      // Some providers emit keep-alive comments or non-JSON data; ignore those.
    }
  }
}

function extractUpstreamErrorMessage(value) {
  if (!value || typeof value !== 'object') return '';
  const error = value.error;
  if (typeof error === 'string') return error.trim();
  if (error && typeof error === 'object') {
    if (typeof error.message === 'string' && error.message.trim()) return error.message.trim();
    if (typeof error.code === 'string' && error.code.trim()) return error.code.trim();
    return '上游返回了错误。';
  }
  if (typeof value.message === 'string' && value.message.trim()) return value.message.trim();
  return '';
}

function streamDeltaHasOutput(delta) {
  if (!delta || typeof delta !== 'object') return false;
  const keys = [
    'content',
    'reasoning_content',
    'reasoning',
    'tool_calls',
    'function_call',
    'audio',
    'refusal'
  ];
  for (const key of keys) {
    const value = delta[key];
    if (typeof value === 'string') {
      if (value.length > 0) return true;
    } else if (Array.isArray(value)) {
      if (value.length > 0) return true;
    } else if (value && typeof value === 'object') {
      if (Object.keys(value).length > 0) return true;
    }
  }
  return false;
}

/**
 * Decide whether a parsed chat.completion.chunk can be committed downstream.
 * Role-only and usage-only chunks are deliberately not enough: a provider can
 * still return an error event before it sends any useful output.
 */
function inspectChatChunk(payload) {
  const error = extractUpstreamErrorMessage(payload);
  if (error) return { type: 'error', message: error };
  if (!Array.isArray(payload.choices)) return null;
  for (const choice of payload.choices) {
    if (!choice || typeof choice !== 'object') continue;
    if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
      return { type: 'commit' };
    }
    if (typeof choice.text === 'string' && choice.text.length > 0) {
      return { type: 'commit' };
    }
    if (streamDeltaHasOutput(choice.delta) || streamDeltaHasOutput(choice.message)) {
      return { type: 'commit' };
    }
  }
  return null;
}

function createStreamProbe() {
  return { buffer: '', dataLines: [], eventName: '' };
}

function flushStreamProbeEvent(state, signals) {
  const data = state.dataLines.join('\n');
  const eventName = state.eventName;
  state.dataLines = [];
  state.eventName = '';
  if (eventName === 'error') {
    let message = '';
    try {
      message = extractUpstreamErrorMessage(JSON.parse(data));
    } catch {
      message = '';
    }
    signals.push({
      type: 'error',
      message: message || safeSnippet(data || '上游流返回了 error 事件。', '')
    });
    return;
  }
  if (!data) return;
  const trimmed = data.trim();
  if (trimmed === '[DONE]') {
    signals.push({ type: 'commit' });
    return;
  }
  try {
    const signal = inspectChatChunk(JSON.parse(trimmed));
    if (signal) signals.push(signal);
  } catch {
    // Keep-alive comments and non-JSON data are not commit signals.
  }
}

/**
 * Parse incremental SSE text (or a whole-body JSON response) and return every
 * commit/error signal in order. Signals do not modify the bytes being relayed.
 */
function feedStreamProbe(state, text, options = {}) {
  const signals = [];
  state.buffer += text || '';
  const lines = state.buffer.split(/\r?\n/);
  state.buffer = lines.pop() || '';
  const handleLine = (line) => {
    if (line === '') {
      flushStreamProbeEvent(state, signals);
      return;
    }
    if (line.startsWith(':')) return;
    if (line.startsWith('event:')) {
      state.eventName = line.slice(6).trim();
      return;
    }
    if (line.startsWith('data:')) {
      let value = line.slice(5);
      if (value.startsWith(' ')) value = value.slice(1);
      state.dataLines.push(value);
    }
  };
  for (const line of lines) handleLine(line);
  if (options.final) {
    if (state.buffer) {
      handleLine(state.buffer);
      state.buffer = '';
    }
    if (state.dataLines.length || state.eventName) flushStreamProbeEvent(state, signals);
  }
  return signals;
}

function classifyStartError(error, port) {
  if (error && error.code === 'EADDRINUSE') {
    return `端口 ${port} 已被占用。请先关闭占用它的应用，或在设置里更换端口。`;
  }
  if (error && error.code === 'EACCES') {
    return `没有权限监听端口 ${port}。请换用 1024–65535 的端口。`;
  }
  return `本地网关启动失败：${error && error.message ? error.message : '未知错误'}`;
}

/**
 * Local OpenAI-compatible gateway. It binds only to 127.0.0.1 and requires a
 * TokenDeck bearer token (stored encrypted by the vault). A direct model name
 * still maps to the first enabled matching key. A `combo:<name>` alias follows
 * an explicit user-configured route and may fail over before committing output.
 */
class GatewayServer {
  constructor({
    vault,
    usage,
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    modelCatalog = null,
    onUsageRecorded = null
  }) {
    this.vault = vault;
    this.usage = usage;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.modelCatalog = modelCatalog;
    this.onUsageRecorded = onUsageRecorded;
    this.server = null;
    this.port = null;
    this._sockets = new Set();
    this._cooldowns = new Map();
  }

  _notifyUsageRecorded() {
    if (typeof this.onUsageRecorded !== 'function') return;
    try {
      this.onUsageRecorded();
    } catch {
      // A UI refresh callback must never affect the upstream response.
    }
  }

  cooldownSnapshot() {
    const now = this.now();
    const items = [];
    for (const [key, entry] of this._cooldowns) {
      if (!entry || !Number.isFinite(entry.until) || entry.until <= now) {
        this._cooldowns.delete(key);
        continue;
      }
      const separator = key.lastIndexOf('\n');
      items.push({
        keyId: key.slice(0, separator),
        model: key.slice(separator + 1),
        until: entry.until,
        remainingMs: entry.until - now,
        reason: entry.reason || '候选暂时降级，稍后自动恢复。',
        httpStatus: Number.isInteger(entry.httpStatus) ? entry.httpStatus : null
      });
    }
    return items.sort((a, b) => a.until - b.until);
  }

  clearCooldown(keyId, model) {
    if (typeof keyId !== 'string' || typeof model !== 'string' || !keyId || !model) return false;
    return this._cooldowns.delete(`${keyId}\n${model}`);
  }

  status() {
    return {
      running: Boolean(this.server && this.server.listening),
      host: GATEWAY_HOST,
      port: this.port,
      version: GATEWAY_VERSION
    };
  }

  start(port = this.vault.getGatewayPort()) {
    if (this.server) return Promise.resolve(this.status());
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handle(req, res).catch((error) => this._handleUncaught(res, error));
      });
      server.requestTimeout = 0;
      server.headersTimeout = 60000;
      server.keepAliveTimeout = 5000;
      server.on('connection', (socket) => {
        this._sockets.add(socket);
        socket.on('close', () => this._sockets.delete(socket));
      });
      const onError = (error) => {
        server.removeListener('listening', onListening);
        this.server = null;
        this.port = null;
        reject(new Error(classifyStartError(error, port)));
      };
      const onListening = () => {
        server.removeListener('error', onError);
        server.on('error', () => {
          // After startup, a listener error is rare (for example the socket was
          // closed externally). /health and start() report the live state.
        });
        this.server = server;
        const address = server.address();
        this.port = typeof address === 'object' && address ? address.port : port;
        resolve(this.status());
      };
      server.once('error', onError);
      server.once('listening', onListening);
      try {
        server.listen({ host: GATEWAY_HOST, port });
      } catch (error) {
        reject(new Error(classifyStartError(error, port)));
      }
    });
  }

  stop() {
    if (!this.server) return Promise.resolve();
    const server = this.server;
    this.server = null;
    const savedPort = this.port;
    this.port = null;
    for (const socket of this._sockets) {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
    }
    this._sockets.clear();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      try {
        server.close(finish);
      } catch {
        finish();
      }
      // server.close waits for keep-alive sockets; we already destroyed all of
      // them above, but keep a safety timer in case a link lingers.
      setTimeout(finish, 1500).unref?.();
      void savedPort;
    });
  }

  async restart(port) {
    await this.stop();
    return this.start(port);
  }

  _checkAuth(req) {
    const supplied = parseBearer(req.headers.authorization);
    if (!supplied) return false;
    let expected;
    try {
      expected = this.vault.getGatewayToken();
    } catch {
      return false;
    }
    return tokenMatches(expected, supplied);
  }

  _handleUncaught(res, error) {
    if (res.writableEnded) return;
    if (res.headersSent) {
      try {
        res.destroy();
      } catch {
        // ignore
      }
      return;
    }
    writeError(res, 500, 'TokenDeck 本地网关发生未预期错误。', 'gateway_error', 'internal_error');
  }

  async _handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      writeError(res, 400, '无效的请求地址。');
      return;
    }

    if (pathname === '/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        writeError(res, 405, '此接口只支持 GET。');
        return;
      }
      const body = JSON.stringify({
        ok: true,
        service: 'tokendeck',
        version: GATEWAY_VERSION,
        host: GATEWAY_HOST,
        port: this.port
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (pathname === '/v1/models' || pathname === '/v1/chat/completions') {
      if (!this._checkAuth(req)) {
        writeError(res, 401, '缺少或错误的 TokenDeck 网关令牌。请在请求头使用 Authorization: Bearer <网关令牌>。', 'authentication_error', 'invalid_api_key');
        return;
      }
    }

    if (pathname === '/v1/models') {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        writeError(res, 405, '此接口只支持 GET。');
        return;
      }
      this._handleModels(res);
      return;
    }

    if (pathname === '/v1/chat/completions') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        writeError(res, 405, '此接口只支持 POST。');
        return;
      }
      await this._handleChat(req, res);
      return;
    }

    writeError(res, 404, '没有这个本地网关接口。支持 GET /health、GET /v1/models、POST /v1/chat/completions。', 'invalid_request_error', 'not_found');
  }

  _handleModels(res) {
    const keyRecords = this.vault.listKeyRecords();
    const records = keyRecords.filter((record) => record.enabled !== false);
    const seen = new Set();
    const data = [];
    const defaultId = this.vault.getDefaultRouteId();
    const defaultRoute = defaultId
      ? this.vault.listRouteRecords().find((route) => route.id === defaultId) || null
      : null;
    if (
      defaultRoute &&
      defaultRoute.enabled !== false &&
      routeCandidates(defaultRoute, keyRecords).length
    ) {
      data.push({ id: AUTO_MODEL_ID, object: 'model', created: 0, owned_by: 'tokendeck-route' });
      seen.add(AUTO_MODEL_ID);
    }
    for (const record of records) {
      for (const model of record.models || []) {
        if (String(model).toLowerCase() === AUTO_MODEL_ID) continue;
        if (seen.has(model)) continue;
        seen.add(model);
        data.push({ id: model, object: 'model', created: 0, owned_by: record.providerId });
      }
    }
    for (const route of this.vault.listRouteRecords()) {
      if (route.enabled === false) continue;
      if (!routeCandidates(route, keyRecords).length) continue;
      const id = routeAlias(route.name);
      if (seen.has(id)) continue;
      seen.add(id);
      data.push({ id, object: 'model', created: 0, owned_by: 'tokendeck-route' });
    }
    writeJson(res, 200, { object: 'list', data });
  }

  _candidateForModel(model) {
    const records = this.vault.listKeyRecords();
    return records.find((record) => record.enabled !== false && Array.isArray(record.models) && record.models.includes(model)) || null;
  }

  async _handleChat(req, res) {
    const startedAt = this.now();
    let raw;
    try {
      raw = await readRequestBody(req);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        writeError(res, error.status, error.message, 'invalid_request_error', error.code);
      } else {
        writeError(res, 400, '读取请求失败。');
      }
      return;
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      writeError(res, 400, '请求体必须是合法的 JSON。');
      return;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      writeError(res, 400, '请求体必须是 JSON 对象。');
      return;
    }
    if (typeof body.model !== 'string' || !body.model.trim()) {
      writeError(res, 400, '缺少 model 字段。');
      return;
    }
    if (body.model.length > 200) {
      writeError(res, 400, 'model 字段过长。');
      return;
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      writeError(res, 400, 'messages 必须是非空数组。');
      return;
    }
    if (body.stream !== undefined && typeof body.stream !== 'boolean') {
      writeError(res, 400, 'stream 必须是布尔值。');
      return;
    }

    const model = body.model.trim();
    const allRoutes = this.vault.listRouteRecords();
    if (isAutoModel(model)) {
      const defaultId = this.vault.getDefaultRouteId();
      const defaultRoute = defaultId
        ? allRoutes.find((item) => item.id === defaultId) || null
        : null;
      if (!defaultRoute) {
        writeError(
          res,
          404,
          '还没有设置 auto 默认路由。请先在 TokenDeck 的“组合路由”页把一条已启用的路由设为默认，再使用 model: auto。',
          'invalid_request_error',
          'default_route_not_set'
        );
        return;
      }
      if (defaultRoute.enabled === false) {
        writeError(
          res,
          404,
          `auto 默认路由 “${defaultRoute.name}” 已停用。请启用它，或在 TokenDeck 中改设其他默认路由。`,
          'invalid_request_error',
          'route_disabled'
        );
        return;
      }
      const candidates = routeCandidates(defaultRoute, this.vault.listKeyRecords());
      if (!candidates.length) {
        writeError(
          res,
          503,
          `auto 默认路由 “${defaultRoute.name}” 没有可用候选。请检查路由中的密钥和模型是否仍存在、密钥是否已启用。`,
          'gateway_error',
          'route_no_candidates'
        );
        return;
      }
      await this._handleRoutedChat(req, res, {
        body,
        model: AUTO_MODEL_ID,
        route: defaultRoute,
        candidates,
        startedAt
      });
      return;
    }
    const route = findRoute(allRoutes, model);
    if (route) {
      if (route.enabled === false) {
        writeError(res, 404, `模型组合 “${route.name}” 已停用。请启用它，或改用其他模型。`, 'invalid_request_error', 'route_disabled');
        return;
      }
      const candidates = routeCandidates(route, this.vault.listKeyRecords());
      if (!candidates.length) {
        writeError(
          res,
          503,
          `模型组合 “${route.name}” 没有可用候选。请检查组合中的密钥和模型是否仍存在、密钥是否已启用。`,
          'gateway_error',
          'route_no_candidates'
        );
        return;
      }
      await this._handleRoutedChat(req, res, {
        body,
        model: routeAlias(route.name),
        route,
        candidates,
        startedAt
      });
      return;
    }
    const record = this._candidateForModel(model);
    if (!record) {
      writeError(
        res,
        404,
        `没有已启用且登记了模型 “${model}” 的密钥。请先在密钥工作台把该模型加入某把已启用密钥。`,
        'invalid_request_error',
        'model_not_found'
      );
      return;
    }

    let secret;
    let authHeaders;
    try {
      secret = this.vault.getKeySecret(record.id);
      authHeaders = upstreamAuthHeaders(record.providerId, secret);
    } catch {
      writeError(res, 500, '无法解密所选密钥。请在密钥工作台重新保存它或检查 Windows 账户。', 'gateway_error', 'key_unreadable');
      return;
    }

    const upstreamUrl = buildChatUrl(record.baseUrl);
    const stream = body.stream === true;
    const upstreamHeaders = {
      ...authHeaders,
      'Content-Type': 'application/json',
      Accept: stream ? 'text/event-stream' : 'application/json',
      'User-Agent': GATEWAY_USER_AGENT,
      'X-Title': 'TokenDeck'
    };
    const modelOutputLimit = this.modelCatalog
      ? this.modelCatalog.outputLimit(record.providerId, model)
      : null;
    const upstreamBody = JSON.stringify(adaptRequestBodyForProvider(body, record.providerId, modelOutputLimit));
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, GATEWAY_HEADER_TIMEOUT_MS);
    const abortForClient = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', abortForClient);

    let usageRecorded = false;
    let directUpstreamStartedAt = null;
    let directUpstreamFinishedAt = null;
    const noteDirectUpstreamEnd = () => {
      if (directUpstreamStartedAt !== null && directUpstreamFinishedAt === null) {
        directUpstreamFinishedAt = this.now();
      }
    };
    const recordUsage = (entry) => {
      if (usageRecorded) return;
      usageRecorded = true;
      const endedAt = this.now();
      if (directUpstreamStartedAt !== null && directUpstreamFinishedAt === null) {
        directUpstreamFinishedAt = endedAt;
      }
      const durationMs = Math.max(0, Math.round(endedAt - startedAt));
      const upstreamMs =
        directUpstreamStartedAt === null
          ? null
          : Math.max(0, Math.round(directUpstreamFinishedAt - directUpstreamStartedAt));
      const overheadMs =
        upstreamMs === null ? null : Math.max(0, Math.round(durationMs) - upstreamMs);
      try {
        this.usage.record({
          keyId: record.id,
          keyLabel: record.label,
          providerId: record.providerId,
          model,
          endpoint: 'chat.completions',
          stream,
          durationMs,
          upstreamMs,
          compressionMs: null,
          overheadMs,
          ...entry
        });
        this._notifyUsageRecorded();
      } catch {
        // Usage history is best-effort; it must never break the user's call.
      }
    };

    let upstream;
    directUpstreamStartedAt = this.now();
    try {
      upstream = await this.fetchImpl(upstreamUrl, {
        method: 'POST',
        headers: upstreamHeaders,
        body: upstreamBody,
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      res.removeListener('close', abortForClient);
      noteDirectUpstreamEnd();
      const detail =
        error && error.name === 'AbortError'
          ? timedOut
            ? '上游在 180 秒内没有返回响应头，已超时。'
            : '客户端在等待上游响应时断开了连接。'
          : error instanceof HttpTransportError
            ? error.message
            : '无法建立到上游的连接。';
      recordUsage({ ok: false, httpStatus: null, error: safeSnippet(detail, secret) });
      if (!res.writableEnded && !res.headersSent) {
        writeError(res, 502, `TokenDeck 网关无法连接上游：${detail}`, 'gateway_error', 'upstream_unreachable');
      }
      return;
    }

    if (!upstream.ok) {
      clearTimeout(timer);
      res.removeListener('close', abortForClient);
      let text = '';
      try {
        text = await upstream.text();
      } catch {
        text = '';
      }
      noteDirectUpstreamEnd();
      const contentType = upstream.headers && upstream.headers.get ? upstream.headers.get('content-type') : '';
      const finalText = text || JSON.stringify(openAiErrorBody('上游返回了错误状态。', 'gateway_error', 'upstream_error'));
      const isJson = /json/i.test(contentType || '') || (() => {
        try {
          JSON.parse(text);
          return true;
        } catch {
          return false;
        }
      })();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      const message = json && json.error && typeof json.error === 'object' ? json.error.message || '' : (json && typeof json.error === 'string' ? json.error : '');
      recordUsage({
        ok: false,
        httpStatus: upstream.status,
        error: safeSnippet(String(message || finalText || `HTTP ${upstream.status}`), secret)
      });
      if (!res.writableEnded) {
        res.writeHead(upstream.status, {
          'Content-Type': isJson ? 'application/json; charset=utf-8' : contentType || 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(finalText),
          'Cache-Control': 'no-store'
        });
        res.end(finalText);
      }
      return;
    }

    if (!stream) {
      let text = '';
      try {
        text = await upstream.text();
      } catch (error) {
        clearTimeout(timer);
        res.removeListener('close', abortForClient);
        noteDirectUpstreamEnd();
        recordUsage({ ok: false, httpStatus: upstream.status, error: '读取上游响应失败。' });
        if (!res.writableEnded && !res.headersSent) {
          writeError(res, 502, 'TokenDeck 网关读取上游响应失败。', 'gateway_error', 'upstream_read_failed');
        }
        return;
      }
      clearTimeout(timer);
      res.removeListener('close', abortForClient);
      noteDirectUpstreamEnd();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      const usage = extractUsage(json) || { promptTokens: null, completionTokens: null, totalTokens: null };
      recordUsage({
        ok: true,
        httpStatus: upstream.status,
        ...usage
      });
      if (!res.writableEnded) {
        const contentType = upstream.headers && upstream.headers.get ? upstream.headers.get('content-type') : '';
        res.writeHead(upstream.status, {
          'Content-Type': contentType || 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(text),
          'Cache-Control': 'no-store'
        });
        res.end(text);
      }
      return;
    }

    // Streaming request: relay upstream SSE bytes unchanged.
    clearTimeout(timer);
    res.removeListener('close', abortForClient);
    res.on('close', abortForClient);
    if (!res.writableEnded && !res.headersSent) {
      const upstreamContentType = upstream.headers && upstream.headers.get ? upstream.headers.get('content-type') : '';
      res.writeHead(upstream.status, {
        'Content-Type': upstreamContentType || 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
    }
    const streamState = { buffer: '', usage: null };
    const decoder = new TextDecoder();
    let abortedByClient = false;
    const noteClientClose = () => {
      if (!res.writableEnded) abortedByClient = true;
    };
    res.on('close', noteClientClose);
    try {
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          if (res.destroyed) {
            abortedByClient = true;
            break;
          }
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          res.write(buffer);
          collectStreamUsage(streamState, decoder.decode(buffer, { stream: true }));
        }
        const tail = decoder.decode();
        if (tail) collectStreamUsage(streamState, tail);
      }
      if (!res.writableEnded) res.end();
      noteDirectUpstreamEnd();
      recordUsage({
        ok: !abortedByClient,
        httpStatus: upstream.status,
        promptTokens: streamState.usage ? streamState.usage.promptTokens : null,
        completionTokens: streamState.usage ? streamState.usage.completionTokens : null,
        totalTokens: streamState.usage ? streamState.usage.totalTokens : null,
        error: abortedByClient ? '客户端提前断开了流式响应。' : null
      });
    } catch (error) {
      res.removeListener('close', abortForClient);
      noteDirectUpstreamEnd();
      const detail = '流式转发中断。';
      recordUsage({ ok: false, httpStatus: upstream.status, error: detail });
      if (!res.writableEnded) res.destroy();
    } finally {
      res.removeListener('close', abortForClient);
      res.removeListener('close', noteClientClose);
    }
  }

  _candidateCooldownKey(candidate) {
    return `${candidate.keyId}\n${candidate.model}`;
  }

  _isCoolingCandidate(candidate) {
    const key = this._candidateCooldownKey(candidate);
    const entry = this._cooldowns.get(key);
    if (!entry) return false;
    if (this.now() >= entry.until) {
      this._cooldowns.delete(key);
      return false;
    }
    return true;
  }

  _coolDownCandidate(
    candidate,
    reason = '候选暂时降级，稍后自动恢复。',
    httpStatus = null
  ) {
    this._cooldowns.set(this._candidateCooldownKey(candidate), {
      until: this.now() + GATEWAY_FAILOVER_COOLDOWN_MS,
      reason: String(reason || '候选暂时降级，稍后自动恢复。').slice(0, 240),
      httpStatus: Number.isInteger(httpStatus) ? httpStatus : null
    });
    if (this._cooldowns.size > 128) {
      for (const [key, entry] of this._cooldowns) {
        if (!entry || entry.until <= this.now()) this._cooldowns.delete(key);
      }
      while (this._cooldowns.size > 128) {
        this._cooldowns.delete(this._cooldowns.keys().next().value);
      }
    }
  }

  _clearCandidateCooldown(candidate) {
    this._cooldowns.delete(this._candidateCooldownKey(candidate));
  }

  _orderedRouteCandidates(candidates) {
    const fresh = [];
    const cooling = [];
    for (const candidate of candidates) {
      if (this._isCoolingCandidate(candidate)) cooling.push(candidate);
      else fresh.push(candidate);
    }
    // If every candidate is cooling down, keep the configured order and retry
    // anyway. A cooldown only lowers priority; it never makes a route unusable.
    return fresh.concat(cooling);
  }

  /**
   * Explicitly configured route: try candidates in order. Fail over only when
   * the previous candidate failed before anything was committed downstream.
   * The client sees one usage record with the whole attempt trail.
   */
  async _handleRoutedChat(req, res, { body, model, route, candidates, startedAt }) {
    const stream = body.stream === true;
    const ordered = this._orderedRouteCandidates(candidates);
    const attempts = [];
    let lastCandidate = null;
    let lastFailure = null;
    let recorded = false;
    let clientClosed = false;
    const compressOnFailover = route.compressOnFailover !== false;
    let forwardedBody = body;
    let compressionChecked = false;
    let compressionResult = null;
    let attemptCompression = null;
    let attemptCompressionMs = 0;
    let attemptUpstreamStartedAt = null;
    const onClientClose = () => {
      if (!res.writableEnded) clientClosed = true;
    };
    res.on('close', onClientClose);

    const pushAttempt = (candidate, attemptStarted, fields) => {
      const endedAt = this.now();
      const attempt = {
        keyId: candidate.keyId,
        keyLabel: candidate.keyLabel,
        providerId: candidate.providerId,
        model: candidate.model,
        ok: fields.ok === true,
        httpStatus: fields.httpStatus === undefined ? null : fields.httpStatus,
        durationMs: Math.max(0, Math.round(endedAt - attemptStarted)),
        upstreamMs:
          attemptUpstreamStartedAt === null
            ? null
            : Math.max(0, Math.round(endedAt - attemptUpstreamStartedAt)),
        compressionMs: Math.max(0, Math.round(attemptCompressionMs)),
        error: fields.error || null,
        compressed: Boolean(attemptCompression),
        contextBeforeChars: attemptCompression ? attemptCompression.beforeChars : null,
        contextAfterChars: attemptCompression ? attemptCompression.afterChars : null
      };
      attempts.push(attempt);
      return attempt;
    };

    const finish = (entry) => {
      if (recorded) return;
      recorded = true;
      const endingKey = lastCandidate || ordered[0];
      const endedAt = this.now();
      const durationMs = Math.max(0, Math.round(endedAt - startedAt));
      const upstreamMs = attempts.reduce(
        (sum, attempt) => sum + (Number.isFinite(attempt.upstreamMs) ? attempt.upstreamMs : 0),
        0
      );
      const compressionMs = attempts.reduce(
        (sum, attempt) => sum + (Number.isFinite(attempt.compressionMs) ? attempt.compressionMs : 0),
        0
      );
      const overheadMs = Math.max(0, durationMs - upstreamMs - compressionMs);
      try {
        this.usage.record({
          keyId: entry.keyId || (endingKey ? endingKey.keyId : null),
          keyLabel: endingKey ? endingKey.keyLabel : '',
          providerId: endingKey ? endingKey.providerId : null,
          model,
          routeName: route.name,
          endpoint: 'chat.completions',
          stream,
          durationMs,
          upstreamMs,
          compressionMs,
          overheadMs,
          attempts: attempts.map((attempt) => ({ ...attempt })),
          ok: entry.ok === true,
          httpStatus: entry.httpStatus === undefined ? null : entry.httpStatus,
          error: entry.error || null,
          promptTokens: entry.promptTokens === undefined ? null : entry.promptTokens,
          completionTokens: entry.completionTokens === undefined ? null : entry.completionTokens,
          totalTokens: entry.totalTokens === undefined ? null : entry.totalTokens
        });
        this._notifyUsageRecorded();
      } catch {
        // Usage history is best-effort; it must never break the user's call.
      }
    };

    try {
      for (let index = 0; index < ordered.length; index += 1) {
        if (clientClosed || res.destroyed) break;
        const candidate = ordered[index];
        lastCandidate = candidate;
        const attemptStarted = this.now();
        attemptCompression = null;
        attemptCompressionMs = 0;
        attemptUpstreamStartedAt = null;
        if (index > 0 && compressOnFailover && !compressionChecked) {
          compressionChecked = true;
          const compressionStartedAt = this.now();
          try {
            const result = compressMessagesForFailover(body.messages);
            if (result.compressed) {
              compressionResult = result;
              forwardedBody = { ...body, messages: result.messages };
            }
          } catch {
            // Compression is an optimization. A malformed edge-case request
            // must still be allowed to fail over with its original body.
            compressionResult = null;
          } finally {
            attemptCompressionMs = Math.max(0, Math.round(this.now() - compressionStartedAt));
          }
        }
        const attemptUsesCompression = Boolean(compressionResult && forwardedBody !== body);
        let secret;
        let authHeaders;
        try {
          secret = this.vault.getKeySecret(candidate.keyId);
          authHeaders = upstreamAuthHeaders(candidate.providerId, secret);
        } catch {
          const message = '无法解密所选密钥。请在密钥工作台重新保存它或检查 Windows 账户。';
          pushAttempt(candidate, attemptStarted, {
            ok: false,
            httpStatus: null,
            error: message
          });
          lastFailure = { kind: 'key_unreadable', message };
          this._coolDownCandidate(candidate, message);
          continue;
        }

        const upstreamUrl = buildChatUrl(candidate.baseUrl);
        const upstreamHeaders = {
          ...authHeaders,
          'Content-Type': 'application/json',
          Accept: stream ? 'text/event-stream' : 'application/json',
          'User-Agent': GATEWAY_USER_AGENT,
          'X-Title': 'TokenDeck'
        };
        attemptCompression = attemptUsesCompression ? compressionResult : null;
        const modelOutputLimit = this.modelCatalog
          ? this.modelCatalog.outputLimit(candidate.providerId, candidate.model)
          : null;
        const routeBudget =
          route.minOutputTokens === undefined
            ? DEFAULT_ROUTE_MIN_OUTPUT_TOKENS
            : route.minOutputTokens;
        const budgetedBody = applyRouteMinOutputTokens(forwardedBody, routeBudget);
        const adapted = adaptRequestBodyForProvider(budgetedBody, candidate.providerId, modelOutputLimit);
        const upstreamBody = JSON.stringify({ ...adapted, model: candidate.model });
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, GATEWAY_HEADER_TIMEOUT_MS);
        const abortForAttempt = () => {
          if (!res.writableEnded) {
            clientClosed = true;
            controller.abort();
          }
        };
        res.on('close', abortForAttempt);

        let upstream;
        attemptUpstreamStartedAt = this.now();
        try {
          upstream = await this.fetchImpl(upstreamUrl, {
            method: 'POST',
            headers: upstreamHeaders,
            body: upstreamBody,
            signal: controller.signal
          });
        } catch (error) {
          clearTimeout(timer);
          res.removeListener('close', abortForAttempt);
          if (clientClosed && !timedOut) {
            const message = '客户端在等待上游响应时断开了连接。';
            pushAttempt(candidate, attemptStarted, {
              ok: false,
              httpStatus: null,
              error: message
            });
            lastFailure = { kind: 'client_aborted', message };
            break;
          }
          const detail =
            error && error.name === 'AbortError'
              ? timedOut
                ? '上游在 180 秒内没有返回响应头，已超时。'
                : '上游请求被中断。'
              : error instanceof HttpTransportError
                ? error.message
                : '无法建立到上游的连接。';
          const message = safeSnippet(detail, secret);
          pushAttempt(candidate, attemptStarted, {
            ok: false,
            httpStatus: null,
            error: message
          });
          lastFailure = { kind: 'unreachable', message };
          this._coolDownCandidate(candidate, message);
          continue;
        }
        clearTimeout(timer);
        res.removeListener('close', abortForAttempt);

        if (clientClosed || res.destroyed) {
          try {
            await upstream.body?.cancel?.();
          } catch {
            // The client is gone; there is no longer anyone to reply to.
          }
          const message = '客户端在等待上游响应时断开了连接。';
          pushAttempt(candidate, attemptStarted, {
            ok: false,
            httpStatus: upstream.status,
            error: message
          });
          lastFailure = { kind: 'client_aborted', message };
          break;
        }

        if (!upstream.ok) {
          let text = '';
          try {
            text = await upstream.text();
          } catch {
            text = '';
          }
          const contentType =
            upstream.headers && upstream.headers.get ? upstream.headers.get('content-type') : '';
          const finalText =
            text ||
            JSON.stringify(
              openAiErrorBody('上游返回了错误状态。', 'gateway_error', 'upstream_error')
            );
          const isJson =
            /json/i.test(contentType || '') ||
            (() => {
              try {
                JSON.parse(text);
                return true;
              } catch {
                return false;
              }
            })();
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          const message =
            (json && json.error && typeof json.error === 'object'
              ? json.error.message || ''
              : json && typeof json.error === 'string'
                ? json.error
                : '') || '';
          const attemptMessage = safeSnippet(
            String(message || finalText || `HTTP ${upstream.status}`),
            secret
          );
          pushAttempt(candidate, attemptStarted, {
            ok: false,
            httpStatus: upstream.status,
            error: attemptMessage
          });
          lastFailure = {
            kind: 'http',
            status: upstream.status,
            finalText,
            contentType,
            isJson,
            message: attemptMessage
          };
          if (isFailoverStatus(upstream.status)) {
            this._coolDownCandidate(candidate, attemptMessage, upstream.status);
            if (index + 1 < ordered.length && !clientClosed) continue;
          }
          if (
            contextLengthError(upstream.status, `${attemptMessage}\n${finalText}`) &&
            index + 1 < ordered.length &&
            !clientClosed
          ) {
            // This candidate's context window was too small for this request.
            // Do not cool it down for other, shorter conversations; move on.
            continue;
          }
          break;
        }

        if (!stream) {
          let text;
          try {
            text = await upstream.text();
          } catch {
            const message = '读取上游响应失败。';
            pushAttempt(candidate, attemptStarted, {
              ok: false,
              httpStatus: upstream.status,
              error: message
            });
            lastFailure = { kind: 'unreachable', message };
            this._coolDownCandidate(candidate, message);
            continue;
          }
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          if (json && typeof json === 'object' && !Array.isArray(json)) {
            const errorMessage = extractUpstreamErrorMessage(json);
            if (errorMessage && !Array.isArray(json.choices)) {
              const message = safeSnippet(errorMessage, secret);
              pushAttempt(candidate, attemptStarted, {
                ok: false,
                httpStatus: upstream.status,
                error: message
              });
              lastFailure = { kind: 'payload', message };
              this._coolDownCandidate(candidate, message, upstream.status);
              continue;
            }
          }
          const emptyReason = emptyCompletionReason(json);
          if (emptyReason) {
            const message = safeSnippet(emptyReason, secret);
            pushAttempt(candidate, attemptStarted, {
              ok: false,
              httpStatus: upstream.status,
              error: message
            });
            lastFailure = { kind: 'empty_response', status: upstream.status, message };
            this._coolDownCandidate(candidate, message, upstream.status);
            if (index + 1 < ordered.length && !clientClosed) continue;
            break;
          }
          const usage =
            extractUsage(json) || {
              promptTokens: null,
              completionTokens: null,
              totalTokens: null
            };
          this._clearCandidateCooldown(candidate);
          pushAttempt(candidate, attemptStarted, {
            ok: true,
            httpStatus: upstream.status
          });
          finish({
            ok: true,
            httpStatus: upstream.status,
            ...usage
          });
          if (!clientClosed && !res.writableEnded && !res.headersSent) {
            const contentType =
              upstream.headers && upstream.headers.get
                ? upstream.headers.get('content-type')
                : '';
            res.writeHead(upstream.status, {
              'Content-Type': contentType || 'application/json; charset=utf-8',
              'Content-Length': Buffer.byteLength(text),
              'Cache-Control': 'no-store'
            });
            res.end(text);
          }
          return;
        }

        const relay = await this._relayRoutedStream(upstream, res, {
          secret,
          onClientAbort: () => controller.abort()
        });
        if (relay.precommitFailure) {
          const message = safeSnippet(relay.precommitFailure, secret);
          pushAttempt(candidate, attemptStarted, {
            ok: false,
            httpStatus: upstream.status,
            error: message
          });
          lastFailure = { kind: 'stream_precommit', message };
          this._coolDownCandidate(candidate, message, upstream.status);
          continue;
        }
        const tokens = {
          promptTokens: relay.promptTokens,
          completionTokens: relay.completionTokens,
          totalTokens: relay.totalTokens
        };
        if (relay.ok) {
          this._clearCandidateCooldown(candidate);
        } else if (!relay.abortedByClient) {
          this._coolDownCandidate(candidate, relay.error || '上游流在提交正文后中断。', upstream.status);
        }
        pushAttempt(candidate, attemptStarted, {
          ok: relay.ok,
          httpStatus: upstream.status,
          error: relay.ok ? null : relay.error
        });
        finish({
          ok: relay.ok,
          httpStatus: upstream.status,
          error: relay.ok ? null : relay.error,
          ...tokens
        });
        return;
      }

      if (!lastFailure) {
        if (clientClosed || res.destroyed) {
          lastFailure = {
            kind: 'client_aborted',
            message: '客户端在等待上游响应时断开了连接。'
          };
        } else {
          lastFailure = {
            kind: 'unreachable',
            message: '模型组合没有可用的候选。'
          };
        }
      }
      const failure = lastFailure;
      finish({
        ok: false,
        httpStatus:
          failure.kind === 'http' || failure.kind === 'empty_response' ? failure.status : null,
        error: failure.message
      });
      if (clientClosed || res.destroyed || res.writableEnded || res.headersSent) return;

      if (failure.kind === 'client_aborted') {
        return;
      }
      if (failure.kind === 'http') {
        res.writeHead(failure.status, {
          'Content-Type': failure.isJson
            ? 'application/json; charset=utf-8'
            : failure.contentType || 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(failure.finalText),
          'Cache-Control': 'no-store'
        });
        res.end(failure.finalText);
        return;
      }
      if (failure.kind === 'key_unreadable') {
        writeError(
          res,
          500,
          `模型组合 “${route.name}” 的候选密钥无法解密。请在密钥工作台重新保存它或检查 Windows 账户。`,
          'gateway_error',
          'key_unreadable'
        );
        return;
      }
      if (failure.kind === 'payload') {
        writeError(
          res,
          502,
          `模型组合 “${route.name}” 的候选均返回错误：${failure.message}`,
          'gateway_error',
          'upstream_error'
        );
        return;
      }
      if (failure.kind === 'empty_response') {
        writeError(
          res,
          502,
          `模型组合 “${route.name}” 的候选均返回了空回答：${failure.message} 可在路由编辑里提高最低输出预算，或改用支持更充足输出的模型。`,
          'gateway_error',
          'empty_response'
        );
        return;
      }
      if (failure.kind === 'stream_precommit') {
        writeError(
          res,
          502,
          `模型组合 “${route.name}” 的所有候选都在返回有效内容前中断：${failure.message}`,
          'gateway_error',
          'upstream_stream_failed'
        );
        return;
      }
      writeError(
        res,
        502,
        `模型组合 “${route.name}” 的候选均不可用：${failure.message}`,
        'gateway_error',
        'upstream_unreachable'
      );
    } finally {
      res.removeListener('close', onClientClose);
    }
  }

  async _relayRoutedStream(upstream, res, { secret = '', onClientAbort = null } = {}) {
    const probe = createStreamProbe();
    const streamState = { buffer: '', usage: null };
    const decoder = new TextDecoder();
    const headBuffers = [];
    let committed = false;
    let abortedByClient = false;
    let precommitFailure = null;
    let relayError = null;
    let failed = false;
    const noteClientClose = () => {
      if (!res.writableEnded) {
        abortedByClient = true;
        try {
          if (onClientAbort) onClientAbort();
        } catch {
          // Aborting upstream is best-effort.
        }
      }
    };
    res.on('close', noteClientClose);

    const commit = () => {
      if (committed) return true;
      if (res.writableEnded || res.destroyed) {
        abortedByClient = true;
        return false;
      }
      const upstreamContentType =
        upstream.headers && upstream.headers.get
          ? upstream.headers.get('content-type')
          : '';
      try {
        res.writeHead(upstream.status || 200, {
          'Content-Type': upstreamContentType || 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        committed = true;
        for (const buffer of headBuffers) res.write(buffer);
        headBuffers.length = 0;
        return true;
      } catch {
        abortedByClient = true;
        return false;
      }
    };

    const handleSignals = (signals) => {
      for (const signal of signals) {
        if (signal.type === 'error') {
          if (!committed) {
            precommitFailure = signal.message || '上游在返回内容前报告了错误。';
            return false;
          }
          relayError = signal.message || '上游流返回了错误事件。';
        } else if (signal.type === 'commit' && !committed) {
          if (!commit()) return false;
        }
      }
      return true;
    };

    try {
      if (upstream.body) {
        for await (const chunk of upstream.body) {
          if (res.destroyed) {
            abortedByClient = true;
            break;
          }
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const decoded = decoder.decode(buffer, { stream: true });
          collectStreamUsage(streamState, decoded);
          const signals = feedStreamProbe(probe, decoded);
          if (!committed) {
            headBuffers.push(buffer);
            const proceed = handleSignals(signals);
            if (precommitFailure) break;
            if (!proceed) {
              if (!committed) break;
            }
          } else {
            res.write(buffer);
            handleSignals(signals);
          }
        }
        const tail = decoder.decode();
        if (abortedByClient) {
          // No complete client to receive the rest of the decoder output.
        } else {
          const tailSignals = feedStreamProbe(probe, tail, { final: true });
          if (tail) {
            collectStreamUsage(streamState, tail);
          }
          // Flush a final SSE data line even when it did not end in a newline.
          collectStreamUsage(streamState, '\n');
          if (!committed && !precommitFailure) {
            if (tail) headBuffers.push(Buffer.from(tail));
            handleSignals(tailSignals);
          } else if (committed && tail && !res.writableEnded) {
            res.write(tail);
            handleSignals(tailSignals);
          } else if (precommitFailure) {
            // A pre-commit error was already found and no bytes were sent.
          }
          if (!committed && !precommitFailure) {
            // A provider may answer a streaming request with a plain JSON body.
            // Do not send it until it has been confirmed to be a real answer.
            const raw = Buffer.concat(headBuffers).toString('utf8');
            let json = null;
            try {
              json = JSON.parse(raw);
            } catch {
              json = null;
            }
            const errorMessage = extractUpstreamErrorMessage(json);
            if (errorMessage) {
              precommitFailure = safeSnippet(errorMessage, secret);
            } else if (json && Array.isArray(json.choices)) {
              if (!commit()) {
                abortedByClient = true;
              }
            } else {
              precommitFailure = '上游在返回任何有效内容前结束了流。';
            }
          }
        }
      } else if (!abortedByClient) {
        precommitFailure = '上游在返回任何有效内容前结束了流。';
      }
    } catch {
      failed = true;
      if (!committed) {
        precommitFailure = abortedByClient
          ? null
          : '读取上游流时发生错误。';
      } else {
        relayError = abortedByClient ? '客户端提前断开了流式响应。' : '流式转发中断。';
        if (!res.writableEnded) {
          try {
            res.destroy();
          } catch {
            // ignore
          }
        }
      }
    } finally {
      res.removeListener('close', noteClientClose);
    }

    let ok = false;
    let error = null;
    if (precommitFailure) {
      error = precommitFailure;
    } else if (abortedByClient) {
      error = '客户端提前断开了流式响应。';
    } else if (!committed) {
      precommitFailure = '上游在返回任何有效内容前结束了流。';
      error = precommitFailure;
    } else if (relayError) {
      error = relayError;
    } else if (!failed) {
      ok = true;
    } else {
      error = '流式转发中断。';
    }
    if (committed && !abortedByClient && !failed && !res.writableEnded) {
      try {
        res.end();
      } catch {
        // The response may have closed between the check and end().
      }
    }

    return {
      committed,
      ok,
      abortedByClient,
      precommitFailure,
      error,
      promptTokens: streamState.usage ? streamState.usage.promptTokens : null,
      completionTokens: streamState.usage ? streamState.usage.completionTokens : null,
      totalTokens: streamState.usage ? streamState.usage.totalTokens : null
    };
  }
}

module.exports = {
  GATEWAY_HOST,
  GATEWAY_VERSION,
  GATEWAY_MAX_BODY_BYTES,
  GATEWAY_FAILOVER_COOLDOWN_MS,
  GatewayHttpError,
  GatewayServer,
  parseBearer,
  tokenMatches,
  readRequestBody,
  extractUsage,
  collectStreamUsage,
  createStreamProbe,
  feedStreamProbe,
  inspectChatChunk,
  classifyStartError,
  openAiErrorBody,
  adaptRequestBodyForProvider,
  applyRouteMinOutputTokens,
  contentHasVisibleAnswer,
  emptyCompletionReason
};
