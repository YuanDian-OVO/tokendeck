import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  Wallet,
  X
} from 'lucide-react';
import {
  cx,
  formatDateTime,
  formatShortTime,
  getKeyStatus,
  unwrapResult
} from './lib.js';

export function ProviderMark({ provider, small = false }) {
  const mark = (provider && provider.mark) || '??';
  const color = (provider && provider.color) || '#6f7185';
  return (
    <span
      className={cx('provider-mark', small && 'is-small')}
      style={{ '--mark': color }}
      aria-hidden="true"
    >
      {mark}
    </span>
  );
}

export function StatusPill({ tone, label }) {
  return (
    <span className={cx('status-pill', tone)}>
      <span className="status-pill-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export function EmptyState({ Icon, title, text, action, compact = false }) {
  return (
    <div className={cx('empty-state', compact && 'is-compact')}>
      <div className="empty-state-icon" aria-hidden="true">
        <Icon size={compact ? 21 : 29} strokeWidth={1.7} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action ? <div className="empty-state-action">{action}</div> : null}
    </div>
  );
}

export function KeyCard({
  item,
  provider,
  api,
  busy,
  onCheck,
  onQuota,
  onToggle,
  onEdit,
  onDelete,
  showToast
}) {
  const [revealed, setRevealed] = useState(null);
  const hideTimer = useRef(null);
  const status = getKeyStatus(item);
  const check = item.lastCheck;
  const quota = item.lastQuota;
  const checkBusy = Boolean(busy[`check:${item.id}`]);
  const quotaBusy = Boolean(busy[`quota:${item.id}`]);
  const toggleBusy = Boolean(busy[`toggle:${item.id}`]);
  const isAnonymous = Boolean(item.anonymous);

  useEffect(() => {
    return () => clearTimeout(hideTimer.current);
  }, []);

  useEffect(() => {
    setRevealed(null);
    clearTimeout(hideTimer.current);
  }, [item.updatedAt]);

  async function handleReveal() {
    if (revealed) {
      clearTimeout(hideTimer.current);
      setRevealed(null);
      return;
    }
    try {
      const result = await api.revealKey(item.id);
      unwrapResult(result, '无法显示这把密钥。');
      setRevealed(result.apiKey);
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setRevealed(null), 30000);
    } catch (error) {
      showToast(error.message || '无法显示这把密钥。', 'error');
    }
  }

  async function handleCopy() {
    try {
      const result = await api.copyKey(item.id);
      unwrapResult(result, '复制失败。');
      showToast('已复制 API Key。Windows 剪贴板可能被其它程序读取。');
    } catch (error) {
      showToast(error.message || '复制失败。', 'error');
    }
  }

  let quotaBody = null;
  if (!provider?.hasBalance) {
    quotaBody = (
      <>
        <div className="quota-top">
          <span>余额查询</span>
          <span className="quota-unavailable">未接入</span>
        </div>
        <p className="quota-desc">该服务商没有统一的余额接口，TokenDeck 不会猜测额度。</p>
      </>
    );
  } else if (quota?.ok) {
    const items = Array.isArray(quota.items) ? quota.items.slice(0, 4) : [];
    quotaBody = (
      <>
        <div className="quota-top">
          <span>余额快照</span>
          <strong>{quota.summary || '—'}</strong>
          <time title={formatDateTime(quota.checkedAt)}>{formatShortTime(quota.checkedAt)}</time>
        </div>
        {items.length > 0 ? (
          <div className="quota-items">
            {items.map((entry, index) => (
              <div className="quota-item" key={`${entry.label}-${index}`}>
                <span>{entry.label}</span>
                <code>{entry.value ?? '—'}</code>
              </div>
            ))}
          </div>
        ) : null}
        {quota.note ? <p className="quota-note">{quota.note}</p> : null}
      </>
    );
  } else if (quota) {
    quotaBody = (
      <>
        <div className="quota-top">
          <span>余额查询未成功</span>
          <time title={formatDateTime(quota.checkedAt)}>{formatShortTime(quota.checkedAt)}</time>
        </div>
        <p className="quota-desc">{quota.message || '服务商接口没有返回可用的余额数据。'}</p>
      </>
    );
  } else {
    quotaBody = (
      <>
        <div className="quota-top">
          <span>余额快照</span>
          <span className="quota-unavailable">尚未查询</span>
        </div>
        <p className="quota-desc">
          {provider?.balanceHint ||
            '点下方“查余额”会用这把密钥请求服务商的余额接口；只保存返回的金额字段与时间。'}
        </p>
      </>
    );
  }

  return (
    <article className={cx('key-card', !item.enabled && 'is-disabled')}>
      <header className="key-card-head">
        <ProviderMark provider={provider} />
        <div className="key-card-title">
          <h3 title={item.label}>{item.label}</h3>
          <p>{provider?.name || item.providerId}</p>
        </div>
        <div className="key-card-head-right">
          <StatusPill tone={status.tone} label={status.label} />
          <label className="switch" title={item.enabled ? '点击停用这把密钥' : '点击启用这把密钥'}>
            <input
              type="checkbox"
              role="switch"
              checked={item.enabled}
              disabled={toggleBusy}
              onChange={(event) => onToggle(item.id, event.target.checked)}
              aria-label={`${item.enabled ? '停用' : '启用'} ${item.label}`}
            />
            <span className="switch-track" aria-hidden="true">
              <span className="switch-thumb" />
            </span>
          </label>
        </div>
      </header>

      <div className="secret-row">
        <code className={cx('secret-value', revealed && 'revealed')}>
          {isAnonymous ? '免登录 · 匿名使用' : revealed ?? item.maskedKey}
        </code>
        {isAnonymous ? null : (
          <>
            <button
              type="button"
              className="icon-button"
              onClick={handleReveal}
              title={revealed ? '隐藏密钥（30 秒后会自动隐藏）' : '显示密钥（30 秒后自动隐藏）'}
              aria-label={revealed ? '隐藏密钥' : '显示密钥'}
            >
              {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={handleCopy}
              title="复制明文密钥"
              aria-label="复制明文密钥"
            >
              <Copy size={16} />
            </button>
          </>
        )}
      </div>

      {item.keyless ? (
        <p className="keyless-note">{provider?.note || '免登录公共入口；匿名额度和模型由服务商控制。'}</p>
      ) : null}

      {item.unreadable ? (
        <div className="inline-warning">
          <AlertTriangle size={14} />
          当前 Windows 账户无法解密这把密钥，请重新保存它以恢复使用。
        </div>
      ) : null}

      <div className="key-detail-row">
        <span className="meta-label">接口</span>
        <code className="meta-url" title={item.baseUrl}>
          {item.baseUrl}
        </code>
      </div>
      <div className="key-detail-row">
        <span className="meta-label">模型</span>
        <span
          className="model-summary"
          title={item.models.length ? item.models.join('\n') : '未填写模型 ID'}
        >
          {item.models.length
            ? `${item.models.slice(0, 2).join(' · ')}${
                item.models.length > 2 ? ` +${item.models.length - 2}` : ''
              }`
            : '未填模型'}
        </span>
      </div>

      <div className={cx('check-box', status.tone)}>
        <div className="check-box-main">
          <span className="check-state">
            <span className="check-dot" aria-hidden="true" />
            {check ? status.label : '未测试'}
          </span>
          {check?.checkedAt ? (
            <time title={formatDateTime(check.checkedAt)}>{formatShortTime(check.checkedAt)}</time>
          ) : null}
        </div>
        {check ? (
          <p className="check-desc" title={check.detail || ''}>
            {check.detail || (check.ok ? '已确认可以完成推理请求。' : '未取得更多信息。')}
          </p>
        ) : (
          <p className="check-desc">点击“测活”会发送一次真实的小请求，可能计入服务商用量。</p>
        )}
      </div>

      <div className={cx('quota-box', quota?.ok ? 'is-ok' : quota ? 'is-bad' : 'is-idle')}>
        {quotaBody}
      </div>

      <footer className="key-card-actions">
        <button
          type="button"
          className="btn btn-soft btn-small"
          onClick={() => onCheck(item.id)}
          disabled={checkBusy}
        >
          <RefreshCw size={15} className={checkBusy ? 'spin' : ''} />
          {checkBusy ? '测活中…' : '测活'}
        </button>
        <button
          type="button"
          className="btn btn-soft btn-small"
          onClick={() => onQuota(item.id)}
          disabled={!provider?.hasBalance || quotaBusy}
          title={provider?.hasBalance ? '查询服务商余额接口' : '该服务商没有统一的余额查询接口'}
        >
          <Wallet size={15} />
          {quotaBusy ? '查询中…' : '查余额'}
        </button>
        <span className="spacer" />
        <button
          type="button"
          className="icon-button"
          onClick={() => onEdit(item)}
          title="编辑密钥"
          aria-label={`编辑 ${item.label}`}
        >
          <Pencil size={16} />
        </button>
        <button
          type="button"
          className="icon-button danger"
          onClick={() => onDelete(item)}
          title="删除密钥"
          aria-label={`删除 ${item.label}`}
        >
          <Trash2 size={16} />
        </button>
      </footer>
    </article>
  );
}

const MAX_KEY_MODELS = 30;

function parseModelIds(value) {
  const seen = new Set();
  const ids = [];
  for (const raw of String(value ?? '').split(/[\n,，]+/)) {
    const id = raw.trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function appendCatalogModels(currentText, catalogModels, limit = MAX_KEY_MODELS) {
  const current = parseModelIds(currentText);
  const full = current.length >= limit;
  if (full) return { text: currentText, added: 0, full };
  const seen = new Set(current);
  const additions = [];
  for (const model of catalogModels) {
    const id = typeof model?.id === 'string' ? model.id.trim() : '';
    if (!id || seen.has(id)) continue;
    if (current.length + additions.length >= limit) break;
    seen.add(id);
    additions.push(id);
  }
  if (!additions.length) return { text: currentText, added: 0, full: false };
  const base = String(currentText ?? '').replace(/\s+$/, '');
  return {
    text: `${base ? `${base}\n` : ''}${additions.join('\n')}`,
    added: additions.length,
    full: false
  };
}

export function KeyFormModal({ mode, initial, providers, api, onClose, onSaved }) {
  const isEdit = mode === 'edit';
  const startProvider =
    providers.find((provider) => provider.id === (isEdit ? initial.providerId : initial?.providerId)) ||
    (!isEdit && providers.find((provider) => provider.keyless)) ||
    providers[0];
  const [form, setForm] = useState(() => ({
    providerId: startProvider.id,
    label: isEdit ? initial.label : initial?.label || '',
    baseUrl: isEdit
      ? initial.baseUrl
      : typeof initial?.baseUrl === 'string'
        ? initial.baseUrl
        : startProvider.baseUrl || '',
    models: isEdit
      ? initial.models.join('\n')
      : typeof initial?.models === 'string'
        ? initial.models
        : startProvider.defaultModels.join('\n'),
    apiKey: ''
  }));
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const catalogSequence = useRef(0);
  const provider = providers.find((entry) => entry.id === form.providerId) || providers[0];
  const isKeylessProvider = Boolean(provider?.keyless);
  const title = isEdit ? '编辑入口' : '登记新入口';
  const canDiscoverModels = provider?.modelCatalog === 'kilo-free';

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !saving) onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, saving]);

  function updateField(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
    if (error) setError('');
  }

  function handleProviderChange(event) {
    const nextId = event.target.value;
    const nextProvider = providers.find((entry) => entry.id === nextId);
    if (!nextProvider) return;
    catalogSequence.current += 1;
    setCatalogBusy(false);
    setCatalog(null);
    setCatalogError('');
    setForm((previous) => ({
      ...previous,
      providerId: nextId,
      baseUrl: nextProvider.baseUrl || '',
      models: nextProvider.defaultModels.join('\n')
    }));
    if (error) setError('');
  }

  async function handleDiscoverModels() {
    if (catalogBusy || saving || !canDiscoverModels) return;
    const sequence = ++catalogSequence.current;
    setCatalogBusy(true);
    setCatalog(null);
    setCatalogError('');
    try {
      if (typeof api?.discoverModels !== 'function') {
        throw new Error('当前版本不支持在线同步，请重启应用后再试。');
      }
      const response = await api.discoverModels(form.providerId);
      const result = unwrapResult(response, '免费模型目录同步失败。');
      const nextCatalog = result.catalog;
      if (!nextCatalog || !Array.isArray(nextCatalog.models)) {
        throw new Error('模型目录返回格式不完整，请稍后再试。');
      }
      if (sequence !== catalogSequence.current) return;
      const merged = appendCatalogModels(form.models, nextCatalog.models);
      if (merged.added > 0) {
        setForm((previous) => ({ ...previous, models: merged.text }));
      }
      setCatalog({
        found: nextCatalog.models.length,
        added: merged.added,
        full: merged.full,
        fetchedAt: nextCatalog.fetchedAt,
        warning: nextCatalog.warning || ''
      });
    } catch (discoverError) {
      if (sequence !== catalogSequence.current) return;
      setCatalogError(discoverError.message || '免费模型目录同步失败，请稍后再试。');
    } finally {
      if (sequence === catalogSequence.current) setCatalogBusy(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    const payload = {
      providerId: form.providerId,
      label: form.label.trim(),
      baseUrl: form.baseUrl.trim(),
      models: form.models,
      apiKey: form.apiKey.trim()
    };
    try {
      const result = isEdit
        ? await api.updateKey(initial.id, payload)
        : await api.addKey(payload);
      unwrapResult(result, '保存失败。');
      onSaved(
        isKeylessProvider
          ? isEdit
            ? '入口已更新。'
            : '免登录入口已保存到本机。'
          : isEdit
            ? '密钥已更新并保持加密。'
            : '密钥已加密保存到本地保险库。'
      );
    } catch (submitError) {
      setError(submitError.message || '保存失败，请稍后再试。');
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="modal-card key-modal" role="dialog" aria-modal="true" aria-labelledby="key-modal-title">
        <header className="modal-head">
          <div>
            <p className="eyebrow">{isEdit ? 'EDIT KEY' : 'NEW KEY'}</p>
            <h2 id="key-modal-title">{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button modal-close"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭"
          >
            <X size={19} />
          </button>
        </header>

        <form onSubmit={handleSubmit}>
          {error ? (
            <div className="form-error" role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="field-grid">
            <label className="field">
              <span>服务商</span>
              <select value={form.providerId} onChange={handleProviderChange} disabled={saving}>
                {providers.map((entry) => (
                  <option value={entry.id} key={entry.id}>
                    {entry.name} · {entry.keyless ? '免登录可用' : entry.region}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>显示名称</span>
              <input
                type="text"
                value={form.label}
                maxLength={60}
                onChange={(event) => updateField('label', event.target.value)}
                placeholder={`留空则使用「${provider?.shortName || '服务商'}」`}
                disabled={saving}
                autoFocus
              />
            </label>
          </div>

          <label className="field">
            <span>接口地址（Base URL）</span>
            <input
              type="url"
              value={form.baseUrl}
              onChange={(event) => updateField('baseUrl', event.target.value)}
              placeholder={provider?.id === 'custom' ? 'https://example.com/v1' : provider?.baseUrl}
              required
              spellCheck={false}
              disabled={saving}
            />
          </label>

          <label className="field">
            <span>
              API Key
              {isKeylessProvider ? '（可选）' : ''}
              {isEdit
                ? isKeylessProvider
                  ? ' · 留空保留当前凭证'
                  : ' · 留空则保留已保存的密钥'
                : null}
            </span>
            <div className="secret-field">
              <input
                type={showKey ? 'text' : 'password'}
                value={form.apiKey}
                onChange={(event) => updateField('apiKey', event.target.value)}
                 placeholder={
                   isKeylessProvider
                     ? isEdit
                       ? '留空保留当前凭证；也可以换用自己的 Key'
                       : '可留空，免登录直接使用公共额度'
                     : isEdit
                       ? '已加密保存；如需更换再粘贴新的 Key'
                       : '粘贴 API Key'
                 }
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={saving}
                 required={!isEdit && !isKeylessProvider}
              />
              <button
                type="button"
                className="field-icon-button"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? '隐藏正在输入的密钥' : '显示正在输入的密钥'}
                title={showKey ? '隐藏密钥' : '显示密钥'}
              >
                {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <small>
              <Lock size={12} />
              {isKeylessProvider
                ? '留空时使用服务商的匿名方式；填入自己的 Key 时使用 Windows DPAPI 加密保存。'
                : '保存时使用 Windows DPAPI 加密；已保存的明文不会再回到这个表单。'}
            </small>
          </label>

          <div className="field">
            <span>模型 ID</span>
            <textarea
              rows={3}
              value={form.models}
              onChange={(event) => updateField('models', event.target.value)}
              placeholder={'每行一个，或用逗号分隔，例如：\ndeepseek-chat\ndeepseek-reasoner'}
              spellCheck={false}
              disabled={saving || catalogBusy}
              aria-label="模型 ID"
            />
            {canDiscoverModels ? (
              <div className="model-catalog-tools">
                <button
                  type="button"
                  className="btn btn-soft btn-small"
                  onClick={handleDiscoverModels}
                  disabled={saving || catalogBusy}
                >
                  <RefreshCw size={13} className={cx(catalogBusy && 'spin')} />
                  {catalogBusy ? '正在同步…' : '同步 Kilo 免费模型'}
                </button>
                <span
                  className={cx(
                    'model-catalog-status',
                    catalog?.warning && 'is-warn',
                    catalog && !catalog.warning && 'is-ok',
                    catalogError && 'is-error'
                  )}
                  aria-live="polite"
                >
                  {catalogBusy
                    ? '正在读取 Kilo 公开目录，不会发送你的 Key…'
                    : catalogError
                      ? catalogError
                      : catalog?.warning
                        ? `${catalog.warning} · 已加入 ${catalog.added} 个`
                        : catalog
                          ? catalog.full
                            ? `已获取 ${catalog.found} 个免费模型，但当前列表已满 ${MAX_KEY_MODELS} 个。`
                            : catalog.added > 0
                              ? `已获取 ${catalog.found} 个免费模型，加入 ${catalog.added} 个 · ${formatDateTime(catalog.fetchedAt)}`
                              : `已获取 ${catalog.found} 个免费模型 · 当前列表已包含 · ${formatDateTime(catalog.fetchedAt)}`
                          : '公开目录会变化；同步只补充当前列表，保存后生效。'}
                </span>
              </div>
            ) : null}
            <small>测活使用列表里的第一个模型；网关只会把包含该模型的请求路由到这把密钥。编辑时清空列表会让它无法被路由。</small>
          </div>

          <div className="provider-note">
            <span>{provider?.note || 'OpenAI 兼容接口'}</span>
            {provider?.keyless ? <b>免登录可用</b> : provider?.balance ? <b>支持余额查询</b> : null}
          </div>

          <footer className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || catalogBusy}>
              <Lock size={15} />
              {saving ? '正在保存…' : isEdit ? '保存修改' : '加密保存'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export function ConfirmDialog({ dialog, onClose }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const danger = dialog.tone === 'danger';

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !submitting) onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, submitting]);

  async function handleConfirm() {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await dialog.onConfirm();
      onClose();
    } catch (confirmError) {
      setError(confirmError.message || '操作没有完成。');
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div className="modal-card confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className={cx('confirm-icon', danger && 'is-danger')} aria-hidden="true">
          {danger ? <AlertTriangle size={24} /> : <Lock size={24} />}
        </div>
        <h2 id="confirm-title">{dialog.title}</h2>
        <p className="confirm-message">{dialog.message}</p>
        {dialog.detail ? <p className="confirm-detail">{dialog.detail}</p> : null}
        {error ? (
          <div className="form-error" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            取消
          </button>
          <button
            type="button"
            className={cx('btn', danger ? 'btn-danger' : 'btn-primary')}
            onClick={handleConfirm}
            disabled={submitting}
          >
            {submitting ? '正在处理…' : dialog.confirmLabel || '确认'}
          </button>
        </div>
      </div>
    </div>
  );
}
