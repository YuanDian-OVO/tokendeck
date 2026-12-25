'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { normalizeApiKey, safeSnippet, redactSecret } = require('./security.cjs');
const { buildChatUrl } = require('./connectivity.cjs');
const { HttpTransportError } = require('./http.cjs');

const GATEWAY_HOST = '127.0.0.1';
const GATEWAY_MAX_BODY_BYTES = 1024 * 1024;
const GATEWAY_HEADER_TIMEOUT_MS = 180000;
const GATEWAY_VERSION = '0.1.0';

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
 * TokenDeck bearer token (stored encrypted by the vault). It deliberately does
 * not implement automatic key rotation between upstreams: one request maps to
 * the first enabled, matching key record.
 */
class GatewayServer {
  constructor({ vault, usage, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    this.vault = vault;
    this.usage = usage;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.server = null;
    this.port = null;
    this._sockets = new Set();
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
    const records = this.vault.listKeyRecords().filter((record) => record.enabled !== false);
    const seen = new Set();
    const data = [];
    for (const record of records) {
      for (const model of record.models || []) {
        if (seen.has(model)) continue;
        seen.add(model);
        data.push({ id: model, object: 'model', created: 0, owned_by: record.providerId });
      }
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
    try {
      secret = normalizeApiKey(this.vault.getKeySecret(record.id));
    } catch {
      writeError(res, 500, '无法解密所选密钥。请在密钥工作台重新保存它或检查 Windows 账户。', 'gateway_error', 'key_unreadable');
      return;
    }

    const upstreamUrl = buildChatUrl(record.baseUrl);
    const stream = body.stream === true;
    const upstreamHeaders = {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      Accept: stream ? 'text/event-stream' : 'application/json',
      'User-Agent': 'TokenDeck/0.1.0',
      'X-Title': 'TokenDeck'
    };
    const upstreamBody = JSON.stringify(body);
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
    const recordUsage = (entry) => {
      if (usageRecorded) return;
      usageRecorded = true;
      const durationMs = this.now() - startedAt;
      try {
        this.usage.record({
          keyId: record.id,
          keyLabel: record.label,
          providerId: record.providerId,
          model,
          endpoint: 'chat.completions',
          stream,
          durationMs,
          ...entry
        });
      } catch {
        // Usage history is best-effort; it must never break the user's call.
      }
    };

    let upstream;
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
        recordUsage({ ok: false, httpStatus: upstream.status, error: '读取上游响应失败。' });
        if (!res.writableEnded && !res.headersSent) {
          writeError(res, 502, 'TokenDeck 网关读取上游响应失败。', 'gateway_error', 'upstream_read_failed');
        }
        return;
      }
      clearTimeout(timer);
      res.removeListener('close', abortForClient);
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
      const detail = '流式转发中断。';
      recordUsage({ ok: false, httpStatus: upstream.status, error: detail });
      if (!res.writableEnded) res.destroy();
    } finally {
      res.removeListener('close', abortForClient);
      res.removeListener('close', noteClientClose);
    }
  }
}

module.exports = {
  GATEWAY_HOST,
  GATEWAY_VERSION,
  GATEWAY_MAX_BODY_BYTES,
  GatewayHttpError,
  GatewayServer,
  parseBearer,
  tokenMatches,
  readRequestBody,
  extractUsage,
  collectStreamUsage,
  classifyStartError,
  openAiErrorBody
};
