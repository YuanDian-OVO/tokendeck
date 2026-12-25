'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_CALL_RECORDS = 200;

function emptyState() {
  return { version: 1, calls: [] };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Local-only call history for the dashboard. There is no analytics or
 * telemetry. Only metadata and token counts are recorded; prompts, replies
 * and API keys are never written to usage.json.
 */
class UsageStore {
  constructor({ filePath, now = () => new Date(), idFactory = () => crypto.randomUUID() }) {
    this.filePath = filePath;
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
      this.state = emptyState();
      this._save();
      return this;
    }
    let parsed = null;
    let raw;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1 || !Array.isArray(parsed.calls)) {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(this.filePath, backup);
      } catch {
        // Keep going with an empty store only if the unreadable file can be
        // moved aside; otherwise surface the problem instead of overwriting it.
        throw new Error('usage.json 无法读取，且无法备份。TokenDeck 没有覆盖它。');
      }
      this.state = emptyState();
      this._save();
      return this;
    }
    this.state = { version: 1, calls: parsed.calls.slice(0, MAX_CALL_RECORDS) };
    return this;
  }

  _save() {
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.renameSync(tempPath, this.filePath);
      } catch {
        if (fs.existsSync(this.filePath)) fs.rmSync(this.filePath, { force: true });
        fs.renameSync(tempPath, this.filePath);
      }
    } catch (error) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // best-effort cleanup only
      }
      throw error;
    }
  }

  record(entry = {}) {
    if (!this.state) throw new Error('调用记录尚未加载。');
    const record = {
      id: this.idFactory(),
      at: this._isoNow(),
      keyId: entry.keyId || null,
      keyLabel: entry.keyLabel || '',
      providerId: entry.providerId || null,
      model: entry.model || '',
      endpoint: entry.endpoint || 'chat.completions',
      stream: Boolean(entry.stream),
      ok: Boolean(entry.ok),
      httpStatus: Number.isInteger(entry.httpStatus) ? entry.httpStatus : null,
      durationMs: Number.isFinite(entry.durationMs) ? Math.max(0, Math.round(entry.durationMs)) : null,
      promptTokens: Number.isFinite(entry.promptTokens) ? entry.promptTokens : null,
      completionTokens: Number.isFinite(entry.completionTokens) ? entry.completionTokens : null,
      totalTokens: Number.isFinite(entry.totalTokens) ? entry.totalTokens : null,
      error: entry.error ? String(entry.error).slice(0, 300) : null
    };
    this.state.calls.unshift(record);
    if (this.state.calls.length > MAX_CALL_RECORDS) this.state.calls.length = MAX_CALL_RECORDS;
    this._save();
    return clone(record);
  }

  listCalls() {
    if (!this.state) throw new Error('调用记录尚未加载。');
    return clone(this.state.calls);
  }

  summary() {
    if (!this.state) throw new Error('调用记录尚未加载。');
    const calls = this.state.calls;
    let okCalls = 0;
    let failedCalls = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let callsWithTokens = 0;
    for (const call of calls) {
      if (call.ok) okCalls += 1;
      else failedCalls += 1;
      if (Number.isFinite(call.totalTokens)) {
        totalTokens += call.totalTokens;
        callsWithTokens += 1;
      }
      if (Number.isFinite(call.promptTokens)) promptTokens += call.promptTokens;
      if (Number.isFinite(call.completionTokens)) completionTokens += call.completionTokens;
    }
    return {
      totalCalls: calls.length,
      okCalls,
      failedCalls,
      promptTokens,
      completionTokens,
      totalTokens,
      callsWithTokens,
      callsRetained: calls.length,
      callsLimit: MAX_CALL_RECORDS,
      lastCallAt: calls.length ? calls[0].at : null
    };
  }

  clear() {
    if (!this.state) throw new Error('调用记录尚未加载。');
    const count = this.state.calls.length;
    this.state = emptyState();
    this._save();
    return count;
  }
}

module.exports = { UsageStore, MAX_CALL_RECORDS };
