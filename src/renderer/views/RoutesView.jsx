import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  Copy,
  GitBranch,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Star,
  Trash2,
  X
} from 'lucide-react';
import { ConfirmDialog, EmptyState, ProviderMark } from '../components.jsx';
import { cx, unwrapResult } from '../lib.js';

const MAX_ROUTE_STEPS = 8;

function firstModelOf(key) {
  return key && Array.isArray(key.models) && key.models.length ? key.models[0] : '';
}

function newStep(keys, taken = []) {
  const takenPairs = new Set(taken.map((step) => `${step.keyId}\n${step.model}`));
  const ordered = [
    ...keys.filter((key) => key.enabled && Array.isArray(key.models) && key.models.length),
    ...keys.filter((key) => !key.enabled && Array.isArray(key.models) && key.models.length)
  ];
  for (const key of ordered) {
    for (const model of key.models) {
      if (!takenPairs.has(`${key.id}\n${model}`)) return { keyId: key.id, model };
    }
  }
  const key = ordered[0];
  return { keyId: key ? key.id : '', model: firstModelOf(key) };
}

function RouteFormModal({ mode, route, initialName = '', keys, providers, api, onClose, onSaved }) {
  const isEdit = mode === 'edit';
  const [name, setName] = useState(isEdit ? route.name : initialName);
  const [steps, setSteps] = useState(() =>
    isEdit && route.steps.length
      ? route.steps.map((step) => ({ keyId: step.keyId, model: step.model }))
      : [newStep(keys)]
  );
  const [compressOnFailover, setCompressOnFailover] = useState(
    isEdit ? route.compressOnFailover !== false : true
  );
  const [minOutputTokens, setMinOutputTokens] = useState(
    isEdit ? String(route.minOutputTokens ?? 512) : '512'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const keysById = useMemo(() => new Map(keys.map((key) => [key.id, key])), [keys]);
  const providersById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers]
  );
  const title = isEdit ? '编辑组合路由' : '新增组合路由';
  const alias = name.trim() ? `combo:${name.trim()}` : 'combo:路由名';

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

  function clearError() {
    if (error) setError('');
  }

  function updateStep(index, patch) {
    setSteps((previous) =>
      previous.map((step, stepIndex) => (stepIndex === index ? { ...step, ...patch } : step))
    );
    clearError();
  }

  function handleKeyChange(index, keyId) {
    const key = keysById.get(keyId);
    const current = steps[index];
    const model =
      key && key.models.includes(current.model) ? current.model : firstModelOf(key);
    updateStep(index, { keyId, model });
  }

  function moveStep(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= steps.length) return;
    setSteps((previous) => {
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    clearError();
  }

  function removeStep(index) {
    if (steps.length <= 1) return;
    setSteps((previous) => previous.filter((_, stepIndex) => stepIndex !== index));
    clearError();
  }

  function addStep() {
    if (steps.length >= MAX_ROUTE_STEPS) return;
    setSteps((previous) => [...previous, newStep(keys, previous)]);
    clearError();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) return;
    const budget = Number(minOutputTokens);
    if (!Number.isInteger(budget) || budget < 0 || budget > 8192) {
      setError('最低输出预算必须是 0 到 8192 之间的整数（0 表示不保底）。');
      return;
    }
    setSaving(true);
    setError('');
    const payload = {
      name: name.trim(),
      steps: steps.map((step) => ({ keyId: step.keyId, model: step.model })),
      compressOnFailover,
      minOutputTokens: budget
    };
    try {
      const result = isEdit
        ? await api.updateRoute(route.id, payload)
        : await api.addRoute(payload);
      unwrapResult(result, '保存组合路由失败。');
      onSaved(
        isEdit
          ? `组合路由已更新，客户端请使用 combo:${payload.name}。`
          : `组合路由已创建，客户端请使用 combo:${payload.name}。`
      );
    } catch (submitError) {
      setError(submitError.message || '保存组合路由失败，请稍后再试。');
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
      <div className="modal-card route-modal" role="dialog" aria-modal="true" aria-labelledby="route-modal-title">
        <header className="modal-head">
          <div>
            <p className="eyebrow">{isEdit ? 'EDIT ROUTE' : 'NEW ROUTE'}</p>
            <h2 id="route-modal-title">{title}</h2>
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

          <label className="field">
            <span>路由名称</span>
            <input
              type="text"
              value={name}
              maxLength={32}
              onChange={(event) => {
                setName(event.target.value);
                clearError();
              }}
              placeholder="例如 daily"
              autoComplete="off"
              spellCheck={false}
              disabled={saving}
              autoFocus
              required
            />
            <small>
              客户端的 <code>model</code> 填写 <code>{alias}</code>。名称支持中文、字母、数字、点、下划线和连字符。
            </small>
          </label>

          <div className="route-editor-head">
            <div>
              <strong>候选线路 · 从上到下尝试</strong>
              <small>每段绑定一把密钥（或它的免登录入口）和已登记的一个模型；同一条路由不能重复同一组合。</small>
            </div>
            <button
              type="button"
              className="btn btn-soft btn-small"
              onClick={addStep}
              disabled={saving || steps.length >= MAX_ROUTE_STEPS}
            >
              <Plus size={14} /> 添加线路
            </button>
          </div>

          <div className="route-editor-steps">
            {steps.map((step, index) => {
              const key = keysById.get(step.keyId);
              const provider = key ? providersById.get(key.providerId) : null;
              const modelOptions = key && Array.isArray(key.models) ? [...key.models] : [];
              if (step.model && !modelOptions.includes(step.model)) modelOptions.push(step.model);
              return (
                <div className="route-editor-step" key={`${index}-${step.keyId}-${step.model}`}>
                  <div className="route-editor-index">
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <small>{index === 0 ? '首选' : '后备'}</small>
                  </div>
                  <div className="route-editor-fields">
                    <label className="field">
                      <span>密钥</span>
                      <select
                        value={step.keyId}
                        onChange={(event) => handleKeyChange(index, event.target.value)}
                        disabled={saving}
                        aria-label={`第 ${index + 1} 段密钥`}
                      >
                        {!key ? <option value={step.keyId}>已失效的密钥</option> : null}
                        {keys.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label} · {providersById.get(item.providerId)?.shortName || item.providerId}
                            {item.enabled ? '' : '（已停用）'}
                          </option>
                        ))}
                      </select>
                      <small>
                        <ProviderMark provider={provider || { mark: '??', color: '#6f7185' }} small />
                        {key
                          ? key.enabled
                            ? provider?.name || key.providerId
                            : '这把密钥已停用，保存后该段不会参与切换。'
                          : '原密钥已删除，请改选其它密钥或移除本段。'}
                      </small>
                    </label>
                    <label className="field">
                      <span>模型</span>
                      <select
                        value={step.model}
                        onChange={(event) => updateStep(index, { model: event.target.value })}
                        disabled={saving || !step.keyId}
                        aria-label={`第 ${index + 1} 段模型`}
                      >
                        {modelOptions.length === 0 ? <option value="">请先给密钥登记模型</option> : null}
                        {modelOptions.map((model) => (
                          <option key={model} value={model}>
                            {key && key.models.includes(model) ? model : `${model}（已不在密钥清单）`}
                          </option>
                        ))}
                      </select>
                      <small>请求发给上游时，会改写成这里选择的模型。</small>
                    </label>
                  </div>
                  <div className="route-editor-step-actions">
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveStep(index, -1)}
                      disabled={saving || index === 0}
                      aria-label={`把第 ${index + 1} 段上移`}
                      title="上移，提高优先级"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveStep(index, 1)}
                      disabled={saving || index === steps.length - 1}
                      aria-label={`把第 ${index + 1} 段下移`}
                      title="下移，降低优先级"
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button is-danger"
                      onClick={() => removeStep(index)}
                      disabled={saving || steps.length <= 1}
                      aria-label={`移除第 ${index + 1} 段`}
                      title="移除这一段"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <label className="route-compression-option">
            <input
              type="checkbox"
              checked={compressOnFailover}
              onChange={(event) => {
                setCompressOnFailover(event.target.checked);
                clearError();
              }}
              disabled={saving}
            />
            <span>
              <strong>切换模型时压缩较早的上下文</strong>
              <small>
                只在换线时直接做本地抽取式摘要，不额外调用模型，尽量保留系统提示与最近消息。摘要只存在本次请求内存中并随下一次请求发出，不写入调用记录；关闭后原样换线。
              </small>
            </span>
          </label>

          <label className="field route-budget-field">
            <span>最低输出预算（兜底 max_completion_tokens）</span>
            <input
              type="number"
              min="0"
              max="8192"
              step="1"
              value={minOutputTokens}
              onChange={(event) => {
                setMinOutputTokens(event.target.value);
                clearError();
              }}
              disabled={saving}
              required
            />
            <small>
              默认 512，避免推理模型把较小的输出预算耗在思考上、最终返回空回答；设为 0 关闭保底。
              仅在路由请求中生效，不会给已经高于下限的值降额。
            </small>
          </label>

          <div className="provider-note route-modal-note">
            <span>
              仅在尚未向客户端提交正文前切换。上游 429、5xx、部分鉴权/配置状态、网络错误和上游错误响应可触发；
              普通 400 等请求参数错误不切换；上下文超限的 400 / 413 / 422 会在还有后备时换线。
              非流式响应若没有正文或工具调用，也会换线。失败过的候选会冷却 30 秒并降低优先级，不会永久禁用。
            </span>
          </div>

          <footer className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Check size={15} />
              {saving ? '正在保存…' : isEdit ? '保存路由' : '创建路由'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

export default function RoutesView({ state, showToast, goKeys }) {
  const routes = state.routes || [];
  const { keys, providers, gateway } = state;
  const [modal, setModal] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [clock, setClock] = useState(() => Date.now());
  const keysById = useMemo(() => new Map(keys.map((key) => [key.id, key])), [keys]);
  const providersById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers]
  );
  const cooldownByStep = useMemo(
    () =>
      new Map(
        (Array.isArray(gateway?.cooldowns) ? gateway.cooldowns : [])
          .filter((entry) => entry && entry.until > clock)
          .map((entry) => [`${entry.keyId}\n${entry.model}`, entry])
      ),
    [gateway?.cooldowns, clock]
  );
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const defaultRouteId = gateway?.defaultRouteId || null;
  const defaultRoute = routes.find((route) => route.id === defaultRouteId) || null;
  const defaultUsable = Boolean(
    defaultRoute &&
      defaultRoute.enabled !== false &&
      defaultRoute.steps.some((step) => {
        const key = keysById.get(step.keyId);
        return key && key.enabled && Array.isArray(key.models) && key.models.includes(step.model);
      })
  );
  const canCreate = keys.some((key) => Array.isArray(key.models) && key.models.length > 0);
  const activeRoutes = routes.filter((route) => route.enabled).length;

  async function copyAlias(alias) {
    try {
      const result = await window.tokenDeck.copyText(alias);
      unwrapResult(result, '复制模型名失败。');
      showToast(`已复制 ${alias}，请把它填到客户端的 model。`);
    } catch (error) {
      showToast(error.message || '复制模型名失败。', 'error');
    }
  }

  async function handleDefault(route, makeDefault) {
    if (busyId) return;
    setBusyId(`default:${route.id}`);
    try {
      const result = await window.tokenDeck.setDefaultRoute(makeDefault ? route.id : null);
      unwrapResult(result, '更新 auto 默认路由失败。');
      showToast(
        makeDefault
          ? `已把 ${route.name} 设为 auto 默认；客户端 model 填 auto 即可按顺序降级。`
          : '已取消 auto 默认路由，/v1/models 不再列出 auto。'
      );
    } catch (error) {
      showToast(error.message || '更新 auto 默认路由失败。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(route, enabled) {
    if (busyId) return;
    setBusyId(`toggle:${route.id}`);
    try {
      const result = await window.tokenDeck.setRouteEnabled(route.id, enabled);
      unwrapResult(result, '更新路由启用状态失败。');
      showToast(
        enabled
          ? `路由 ${route.name} 已启用。`
          : route.id === defaultRouteId
            ? `路由 ${route.name} 已停用；auto 默认入口也暂时不可用。`
            : `路由 ${route.name} 已停用，直连模型不受影响。`
      );
    } catch (error) {
      showToast(error.message || '更新路由启用状态失败。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleClearCooldown(keyId, model) {
    if (busyId) return;
    setBusyId(`cooldown:${keyId}:${model}`);
    try {
      const result = unwrapResult(
        await window.tokenDeck.clearRouteCooldown(keyId, model),
        '恢复候选优先失败。'
      );
      showToast(result.cleared ? '已清除冷却，这段候选会按路由顺序重新参与尝试。' : '冷却已过期或这段候选已不在冷却中。');
    } catch (error) {
      showToast(error.message || '恢复候选优先失败。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  function requestDelete(route) {
    const defaultNote =
      route.id === defaultRouteId
        ? ' 它当前是 auto 默认路由；删除后 auto 也会被清空，需要重新指定默认路由。'
        : '';
    setConfirm({
      title: `删除组合路由“${route.name}”？`,
      message: `客户端对 combo:${route.name} 的请求将不再匹配到这条路由。${defaultNote}`,
      detail: '只删除这条路由配置。它引用的密钥、模型、余额快照与已有调用记录都会保留；直接使用模型名的请求也不受影响。',
      confirmLabel: '删除路由',
      tone: 'danger',
      onConfirm: async () => {
        const result = await window.tokenDeck.removeRoute(route.id);
        unwrapResult(result, '删除组合路由失败。');
        showToast(`组合路由 ${route.name} 已删除。`);
      }
    });
  }

  function openAdd() {
    setModal({ mode: 'add', route: null });
  }

  return (
    <div className="view-stack routes-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">ORDERED FAILOVER</p>
          <h1>组合路由</h1>
          <p className="page-desc">
            把自带 Key 或免登录的模型排好先后顺序：显式使用 <code>combo:名称</code>，或把一条路由设为 <code>auto</code> 默认后只填 <code>model: auto</code>，请求会在失败或上下文超限时自动尝试下一段。
            直接写普通模型名仍然直连，不会切换。
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={openAdd}
            disabled={!canCreate}
            title={canCreate ? '' : '请先到密钥工作台登记至少一个带模型的入口'}
          >
            <Plus size={17} /> 新增路由
          </button>
        </div>
      </header>

      <section
        className={cx('panel route-auto-banner', defaultRoute && !defaultUsable && 'is-warning')}
        aria-label="auto 默认路由"
      >
        <div className="route-auto-main">
          <span className="route-auto-icon" aria-hidden="true">
            <Star size={19} />
          </span>
          {defaultRoute && defaultUsable ? (
            <div>
              <p className="eyebrow">DEFAULT ROUTE</p>
              <h3>
                <code>model: auto</code> 会使用路由「{defaultRoute.name}」
              </h3>
              <p>
                客户端统一填写 <code>auto</code> 即可。每次请求都会按「{defaultRoute.name}」当前启用的候选顺序降级；修改路由时不需要改客户端配置。
              </p>
            </div>
          ) : defaultRoute ? (
            <div>
              <p className="eyebrow">DEFAULT ROUTE · UNAVAILABLE</p>
              <h3>
                <code>auto</code> 当前不可用：默认路由「{defaultRoute.name}」已停用或没有可用候选
              </h3>
              <p>启用这条路由并检查密钥和模型后，auto 会自动重新出现在 /v1/models；也可以把其他可用路由设为默认。</p>
            </div>
          ) : (
            <div>
              <p className="eyebrow">DEFAULT ROUTE</p>
              <h3>指定一条路由，让客户端统一填写 auto</h3>
              <p>
                创建组合后，在任意可用路由的卡片上点「设为 auto 默认」。之后客户端 model 只填 <code>auto</code>，就能按该路由的候选顺序切换；普通模型名仍然直连。
              </p>
            </div>
          )}
        </div>
        {defaultRoute && defaultUsable ? (
          <button type="button" className="btn btn-soft btn-small" onClick={() => copyAlias('auto')}>
            <Copy size={14} /> 复制 auto
          </button>
        ) : null}
      </section>

      <section className="panel route-intro">
        <div className="route-intro-main">
          <div className="route-intro-icon" aria-hidden="true">
            <GitBranch size={23} />
          </div>
          <div>
            <h3>一次只在一条线路上得到结果，失败才继续往下走</h3>
            <p>
              从上到下按优先级尝试，成功立即停止。上游的限流、服务异常、部分鉴权或配置错误、网络故障，以及尚未输出正文即报错的流式响应，会触发下一段；
              请求参数错误不会。已经向客户端输出正文后不能再回滚切换。
            </p>
          </div>
        </div>
          <div className="route-intro-facts">
          <div>
            <strong>{routes.length}</strong>
            <span>条路由</span>
          </div>
          <div>
            <strong>{activeRoutes}</strong>
            <span>条已启用</span>
          </div>
          <div>
            <strong>30 秒</strong>
            <span>失败候选暂时降级</span>
          </div>
        </div>
      </section>

      {routes.length === 0 ? (
        <section className="panel routes-empty-panel">
          <EmptyState
            Icon={GitBranch}
            title={canCreate ? '还没有组合路由' : '先登记一个带模型的入口'}
            text={
              canCreate
                ? '例如首选一个会用完额度的免费模型，再放一个可用备用模型。同一个请求用 combo:名称 调用；普通模型名仍然直连。'
                : '组合路由的每一段都需要绑定一个已登记的模型；入口可以自带 Key，也可以是免登录公共 API。请先去密钥工作台新增入口。'
            }
            action={
              canCreate ? (
                <button type="button" className="btn btn-primary" onClick={openAdd}>
                  <Plus size={17} /> 创建第一条路由
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={goKeys}>
                  去密钥工作台
                </button>
              )
            }
          />
          <div className="route-empty-example" aria-label="组合路由示例">
            <span>model</span>
            <code>combo:daily</code>
            <ArrowDown size={14} />
            <span className="route-example-step">01 首选入口 · 模型</span>
            <ArrowDown size={14} />
            <span className="route-example-step">02 备用入口 · 下一步模型</span>
          </div>
        </section>
      ) : (
        <section className="route-list" aria-label="组合路由列表">
          {routes.map((route) => {
            const alias = `combo:${route.name}`;
            const stepStates = route.steps.map((step) => {
              const key = keysById.get(step.keyId);
              if (!key) return { step, key: null, status: 'missing', label: '密钥已删除' };
              if (!key.enabled) return { step, key, status: 'disabled', label: '密钥已停用' };
              if (!Array.isArray(key.models) || !key.models.includes(step.model)) {
                return { step, key, status: 'model-missing', label: '模型已移除' };
              }
              return { step, key, status: 'ready', label: '可用' };
            });
            const readyCount = stepStates.filter((entry) => entry.status === 'ready').length;
            const unavailableCount = stepStates.length - readyCount;
            const usable = route.enabled && readyCount > 0;
            const isDefault = route.id === defaultRouteId;
            const routeCooldowns = route.steps
              .map((step) => cooldownByStep.get(`${step.keyId}\n${step.model}`))
              .filter(Boolean);
            return (
              <article className={cx('panel route-card', !usable && 'is-inactive')} key={route.id}>
                <header className="route-card-head">
                  <div className="route-card-title">
                    <span className="route-card-mark" aria-hidden="true">
                      <GitBranch size={21} />
                    </span>
                    <div>
                      <div className="route-title-line">
                        <h3>{route.name}</h3>
                        <span className={cx('route-state-tag', usable ? 'is-ready' : route.enabled ? 'is-error' : 'is-off')}>
                          {usable ? '已生效' : route.enabled ? '无可用线路' : '已停用'}
                        </span>
                        <span className={cx('route-compress-tag', route.compressOnFailover === false && 'is-off')}>
                          换线压缩 {route.compressOnFailover === false ? '关' : '开'}
                        </span>
                        <span className={cx('route-budget-tag', route.minOutputTokens === 0 && 'is-off')}>
                          {route.minOutputTokens === 0 ? '输出保底 关' : `输出保底 ${route.minOutputTokens ?? 512}`}
                        </span>
                        {isDefault ? (
                          <span className="route-default-tag">
                            <Star size={10} /> auto 默认
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="route-alias"
                        onClick={() => copyAlias(alias)}
                        title="复制组合模型名"
                      >
                        <code>{alias}</code>
                        <Copy size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="route-card-actions">
                    <button
                      type="button"
                      className={cx('btn btn-small route-default-button', isDefault ? 'btn-soft' : 'btn-secondary')}
                      onClick={() => handleDefault(route, !isDefault)}
                      disabled={Boolean(busyId) || (!isDefault && !usable)}
                      title={
                        !isDefault && !usable
                          ? '只有已启用且至少有一段可用候选的路由才能设为 auto 默认'
                          : isDefault
                            ? '取消 auto 默认路由'
                            : '设为客户端 model: auto 时使用的默认路由'
                      }
                    >
                      <Star size={14} />{' '}
                      {busyId === `default:${route.id}`
                        ? '正在保存…'
                        : isDefault
                          ? '取消默认'
                          : '设为 auto 默认'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => setModal({ mode: 'edit', route })}
                    >
                      <Pencil size={14} /> 编辑
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small route-delete-button"
                      onClick={() => requestDelete(route)}
                      aria-label={`删除组合路由 ${route.name}`}
                      title="删除路由"
                    >
                      <Trash2 size={14} />
                    </button>
                    <label className="switch route-switch" title={route.enabled ? '停用这条路由' : '启用这条路由'}>
                      <input
                        type="checkbox"
                        checked={route.enabled}
                        onChange={(event) => handleToggle(route, event.target.checked)}
                        disabled={Boolean(busyId)}
                        aria-label={`${route.enabled ? '停用' : '启用'}组合路由 ${route.name}`}
                      />
                      <span className="switch-track">
                        <span className="switch-thumb" />
                      </span>
                    </label>
                  </div>
                </header>

                <div className="route-flow">
                  {stepStates.map(({ step, key, status, label }, index) => {
                    const provider = key ? providersById.get(key.providerId) : null;
                    const cooldown =
                      status === 'ready'
                        ? cooldownByStep.get(`${step.keyId}\n${step.model}`)
                        : null;
                    const coolingSeconds = cooldown
                      ? Math.max(1, Math.ceil((cooldown.until - clock) / 1000))
                      : null;
                    return (
                      <div className="route-flow-item" key={`${route.id}:${step.keyId}:${step.model}`}>
                        {index > 0 ? (
                          <div className="route-flow-link" aria-hidden="true">
                            <span />
                            <ArrowDown size={14} />
                            <small>失败时切换</small>
                          </div>
                        ) : null}
                        <div className={cx('route-step', status !== 'ready' && 'is-unavailable')}>
                          <span className="route-step-number">{String(index + 1).padStart(2, '0')}</span>
                          <ProviderMark
                            provider={
                              provider || {
                                mark: '??',
                                color: '#6f7185',
                                name: '未知服务商',
                                shortName: '未知'
                              }
                            }
                            small
                          />
                          <div className="route-step-main">
                            <strong>{key ? key.label : '已删除的密钥'}</strong>
                            <small>{provider?.name || key?.providerId || '无法解析服务商'}</small>
                          </div>
                          <code className="route-step-model">{step.model}</code>
                          <span
                            className={cx(
                              'route-step-status',
                              status === 'ready' ? (cooldown ? 'is-cooling' : 'is-ready') : 'is-down'
                            )}
                            title={cooldown ? cooldown.reason : undefined}
                          >
                            {status === 'ready' ? (
                              cooldown ? <Clock size={12} /> : <Check size={12} />
                            ) : (
                              <AlertTriangle size={12} />
                            )}
                            {cooldown ? `冷却 ${coolingSeconds} 秒` : label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {routeCooldowns.length ? (
                  <div className="route-cooldowns" role="status">
                    <div className="route-cooldown-head">
                      <Clock size={14} />
                      <strong>{routeCooldowns.length} 段候选暂时冷却</strong>
                      <span>到时间自动恢复，不会永久停用。</span>
                    </div>
                    <ul>
                      {routeCooldowns.map((entry) => {
                        const candidateKey = keysById.get(entry.keyId);
                        const remaining = Math.max(1, Math.ceil((entry.until - clock) / 1000));
                        return (
                          <li key={`${entry.keyId}\n${entry.model}`}>
                            <div className="route-cooldown-copy">
                              <strong>
                                {candidateKey ? candidateKey.label : '已删除的密钥'} · {entry.model}
                              </strong>
                              <small>
                                {entry.httpStatus ? `HTTP ${entry.httpStatus} · ` : ''}
                                {entry.reason}
                              </small>
                            </div>
                            <span className="route-cooldown-time">{remaining} 秒后恢复</span>
                            <button
                              type="button"
                              className="btn btn-soft btn-small"
                              onClick={() => handleClearCooldown(entry.keyId, entry.model)}
                              disabled={Boolean(busyId)}
                            >
                              <RotateCcw size={12} />{' '}
                              {busyId === `cooldown:${entry.keyId}:${entry.model}`
                                ? '正在恢复…'
                                : '恢复优先'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}

                <footer className="route-card-foot">
                  <span>
                    {route.enabled
                      ? readyCount > 0
                        ? `${readyCount} 段可用${unavailableCount ? ` · 另有 ${unavailableCount} 段当前被跳过` : ''}`
                        : '路由已启用，但所有候选段都不可用；调用会返回 route_no_candidates，不会尝试任何上游。'
                      : '路由已停用；/v1/models 不列出该别名，调用返回 route_disabled。'}
                  </span>
                  {route.enabled && unavailableCount > 0 ? (
                    <span className="route-foot-warning">
                      <AlertTriangle size={13} /> 停用或删改了密钥/模型后，不可用段会被自动跳过。
                    </span>
                  ) : null}
                </footer>
              </article>
            );
          })}
        </section>
      )}

      <aside className="route-boundary">
        <ShieldCheck size={18} aria-hidden="true" />
        <div>
          <strong>先了解边界，再依赖它</strong>
          <p>
            这是按顺序的故障转移，不是并发负载均衡，也不保证换一个模型就能完成原来任务。每段可以使用自己的 API Key，也可以使用免登录公共入口；
            失败前的请求可能已被上游计费；切换成功也不代表原服务商没有产生用量。开启换线压缩后，较早对话的摘录会随下一次请求发给你选择的后备服务商，对话内容仍应视为会发送给所选服务商。调用尝试记录不保存提示词或回复正文。
          </p>
        </div>
      </aside>

      {modal ? (
        <RouteFormModal
          mode={modal.mode}
          route={modal.route}
          initialName={
            modal.mode === 'add' && routes.length === 0
              ? 'daily'
              : modal.mode === 'add'
                ? ''
                : ''
          }
          keys={keys}
          providers={providers}
          api={window.tokenDeck}
          onClose={() => setModal(null)}
          onSaved={(message) => {
            setModal(null);
            showToast(message);
          }}
        />
      ) : null}
      {confirm ? <ConfirmDialog dialog={confirm} onClose={() => setConfirm(null)} /> : null}
    </div>
  );
}
