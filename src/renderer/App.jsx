import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Check,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Lock,
  Plus,
  Server,
  Settings,
  ShieldCheck,
  WifiOff,
  X
} from 'lucide-react';
import { ConfirmDialog, KeyFormModal } from './components.jsx';
import Overview from './views/Overview.jsx';
import KeysView from './views/KeysView.jsx';
import DirectoryView from './views/DirectoryView.jsx';
import GatewayView from './views/GatewayView.jsx';
import RoutesView from './views/RoutesView.jsx';
import UsageView from './views/UsageView.jsx';
import SettingsView from './views/SettingsView.jsx';
import { CHECK_LABELS, cx, unwrapResult } from './lib.js';

const NAV_ITEMS = [
  { id: 'overview', label: '总览', icon: LayoutDashboard },
  { id: 'keys', label: '密钥工作台', icon: KeyRound },
  { id: 'directory', label: '免费 API 目录', icon: BookOpen },
  { id: 'gateway', label: '统一调用入口', icon: Server },
  { id: 'routes', label: '组合路由', icon: GitBranch },
  { id: 'usage', label: '用量与余额', icon: BarChart3 },
  { id: 'settings', label: '设置与边界', icon: Settings }
];

const NAV_IDS = new Set(NAV_ITEMS.map((item) => item.id));

function routeFromHash() {
  if (typeof window === 'undefined') return 'overview';
  const hash = window.location.hash.replace(/^#\/?/, '');
  return NAV_IDS.has(hash) ? hash : 'overview';
}

function BrandMark({ small = false }) {
  return (
    <span className={cx('brand-mark', small && 'is-small')} aria-hidden="true">
      <KeyRound size={small ? 18 : 22} strokeWidth={2.05} />
      <span className="brand-mark-dot" />
    </span>
  );
}

export default function App() {
  const [state, setState] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [route, setRoute] = useState(routeFromHash);
  const [toasts, setToasts] = useState([]);
  const [keyModal, setKeyModal] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState({});
  const busyRef = useRef(new Set());
  const toastSeq = useRef(0);
  const contentRef = useRef(null);

  const currentNav = NAV_ITEMS.find((item) => item.id === route) || NAV_ITEMS[0];

  const dismissToast = useCallback((id) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback((message, tone = 'success') => {
    const id = ++toastSeq.current;
    setToasts((previous) => [...previous.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, tone === 'error' ? 6200 : 3600);
  }, []);

  const go = useCallback((next) => {
    const safeRoute = NAV_IDS.has(next) ? next : 'overview';
    setRoute(safeRoute);
    if (window.location.hash !== `#${safeRoute}`) {
      window.location.hash = safeRoute;
    }
  }, []);

  const lock = useCallback((key) => {
    if (busyRef.current.has(key)) return false;
    busyRef.current.add(key);
    setBusy((previous) => ({ ...previous, [key]: true }));
    return true;
  }, []);

  const unlock = useCallback((key) => {
    busyRef.current.delete(key);
    setBusy((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }, []);

  useEffect(() => {
    let active = true;
    if (!window.tokenDeck) {
      setFatal(
        '没有检测到桌面桥接。请在 Electron 应用中运行 TokenDeck（npm start），不要在普通浏览器里直接打开 Vite 页面。'
      );
      return undefined;
    }
    window.tokenDeck
      .getState()
      .then((initialState) => {
        if (active) setState(initialState);
      })
      .catch((error) => {
        if (active) setFatal(error?.message || '无法读取本机保险库。');
      });
    const unsubscribe = window.tokenDeck.onStateChanged((nextState) => {
      if (active) setState(nextState);
    });
    return () => {
      active = false;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  useEffect(() => {
    function handleHashChange() {
      setRoute(routeFromHash());
    }
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    document.title = `${currentNav.label} · TokenDeck`;
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [currentNav.label]);

  const copyText = useCallback(
    async (text, label = '文本') => {
      try {
        const result = await window.tokenDeck.copyText(text);
        unwrapResult(result, '复制失败。');
        showToast(`已复制${label}。`);
      } catch (error) {
        showToast(error.message || '复制失败。', 'error');
      }
    },
    [showToast]
  );

  const handleCheck = useCallback(
    async (id) => {
      const busyKey = `check:${id}`;
      if (!lock(busyKey)) return;
      try {
        const response = await window.tokenDeck.checkKey(id);
        unwrapResult(response, '测活请求没有完成。');
        const result = response.result || {};
        if (result.ok) {
          showToast(`测活通过${result.model ? ` · ${result.model}` : ''}。`);
        } else {
          const reason = result.detail || CHECK_LABELS[result.status] || '未确认成功';
          showToast(`测活未通过：${reason}`, 'error');
        }
      } catch (error) {
        showToast(error.message || '测活请求失败。', 'error');
      } finally {
        unlock(busyKey);
      }
    },
    [lock, unlock, showToast]
  );

  const handleQuota = useCallback(
    async (id) => {
      const busyKey = `quota:${id}`;
      if (!lock(busyKey)) return;
      try {
        const response = await window.tokenDeck.queryQuota(id);
        unwrapResult(response, '余额查询没有完成。');
        const result = response.result || {};
        if (result.ok) {
          showToast(`余额快照已更新${result.summary ? `：${result.summary}` : '。'}`);
        } else {
          showToast(`余额查询未成功：${result.message || '服务商没有返回可用的余额数据。'}`, 'error');
        }
      } catch (error) {
        showToast(error.message || '余额查询失败。', 'error');
      } finally {
        unlock(busyKey);
      }
    },
    [lock, unlock, showToast]
  );

  const handleToggle = useCallback(
    async (id, enabled) => {
      const busyKey = `toggle:${id}`;
      if (!lock(busyKey)) return;
      try {
        const result = await window.tokenDeck.setKeyEnabled(id, enabled);
        unwrapResult(result, '更新密钥启用状态失败。');
        showToast(enabled ? '已启用这把密钥。' : '已停用这把密钥。');
      } catch (error) {
        showToast(error.message || '更新密钥启用状态失败。', 'error');
      } finally {
        unlock(busyKey);
      }
    },
    [lock, unlock, showToast]
  );

  function openAddKey(initial = null) {
    setKeyModal({ mode: 'add', initial });
  }

  function handleEditKey(item) {
    setKeyModal({ mode: 'edit', initial: item });
  }

  function requestDelete(item) {
    setConfirm({
      title: `删除「${item.label}」？`,
      message: '这会从本机保险库中删除这个入口的本地凭证，以及它已有的测活和余额快照。',
      detail: '不会在上游服务商处吊销或删除这把 API Key；需要的话请自行去服务商控制台处理。',
      confirmLabel: '删除入口',
      tone: 'danger',
      onConfirm: async () => {
        const result = await window.tokenDeck.removeKey(item.id);
        unwrapResult(result, '删除密钥失败。');
        showToast('入口已从本地保险库删除。');
      }
    });
  }

  function handleUsePreset(entry) {
    const provider = state?.providers.find((item) => item.id === entry.presetId);
    if (!provider) {
      showToast('这个目录条目没有对应的本地服务商预设。', 'error');
      return;
    }
    openAddKey({
      providerId: provider.id,
      baseUrl: entry.baseUrl || provider.baseUrl,
      models: (entry.models.length ? entry.models : provider.defaultModels).join('\n'),
      label: entry.name
    });
  }

  const brandStatus = useMemo(() => {
    if (!state) return { label: '加载中', tone: 'waiting' };
    if (state.gateway.running) return { label: '在线', tone: 'online' };
    if (state.gateway.enabled && state.gateway.error) return { label: '启动失败', tone: 'error' };
    if (state.gateway.enabled) return { label: '正在启动', tone: 'waiting' };
    return { label: '已停止', tone: 'offline' };
  }, [state]);

  if (!state) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <BrandMark />
          <p className="eyebrow">LOCAL-FIRST KEY OPERATIONS</p>
          <h1>{fatal ? '无法打开 TokenDeck' : '正在打开本机保险库'}</h1>
          {fatal ? (
            <>
              <p className="boot-message">{fatal}</p>
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                重新加载
              </button>
            </>
          ) : (
            <>
              <p className="boot-message">正在读取 vault.json 与 usage.json，不连接任何服务器。</p>
              <div className="boot-loader" aria-label="加载中">
                <span />
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button type="button" className="brand" onClick={() => go('overview')} aria-label="回到总览">
          <BrandMark />
          <span className="brand-copy">
            <strong>TokenDeck</strong>
            <small>本地 API 工作台</small>
          </span>
        </button>

        <nav className="sidebar-nav" aria-label="主导航">
          <p className="nav-caption">工作区</p>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                type="button"
                key={item.id}
                className={cx('nav-item', route === item.id && 'is-active')}
                onClick={() => go(item.id)}
                aria-current={route === item.id ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={1.9} />
                <span>{item.label}</span>
                {item.id === 'keys' && state.keys.length > 0 ? (
                  <em className="nav-count">{state.keys.length}</em>
                ) : null}
                {item.id === 'gateway' && state.gateway.running ? (
                  <span className="nav-live-dot" title="本地网关在线" aria-label="本地网关在线" />
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-middle">
          <p className="nav-caption">本机状态</p>
          <button type="button" className="sidebar-gateway-card" onClick={() => go('gateway')}>
            <span className="sidebar-gateway-top">
              <span className={cx('sidebar-gateway-label', brandStatus.tone)}>
                <span className="status-dot" aria-hidden="true" />
                本地网关
              </span>
              <ArrowUpRight size={15} />
            </span>
            <strong>{brandStatus.label}</strong>
            <code>127.0.0.1:{state.gateway.port}</code>
          </button>
        </div>

        <div className="sidebar-footer">
          <span>
            <ShieldCheck size={15} /> 数据只留在这台电脑
          </span>
          <span className="sidebar-version">TokenDeck v{state.app.version}</span>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-crumb">
            <span>TokenDeck</span>
            <span className="topbar-slash">/</span>
            <strong>{currentNav.label}</strong>
          </div>
          <div className="topbar-right">
            <span className={cx('topbar-chip', !state.app.dpapiAvailable && 'is-warn')}>
              <Lock size={13} /> DPAPI {state.app.dpapiAvailable ? '已启用' : '不可用'}
            </span>
            <span className="topbar-chip">
              <WifiOff size={13} /> 零遥测
            </span>
            <button type="button" className="btn btn-primary btn-small" onClick={() => openAddKey()}>
              <Plus size={15} /> 添加入口
            </button>
          </div>
        </header>

        <main className="app-content" ref={contentRef}>
          <div className="app-content-inner">
            {route === 'overview' && (
              <Overview
                state={state}
                go={go}
                onAddKey={() => openAddKey()}
                onCopyText={copyText}
              />
            )}
            {route === 'keys' && (
              <KeysView
                state={state}
                busy={busy}
                onAddKey={() => openAddKey()}
                onCheck={handleCheck}
                onQuota={handleQuota}
                onToggle={handleToggle}
                onEdit={handleEditKey}
                onDelete={requestDelete}
                showToast={showToast}
              />
            )}
            {route === 'directory' && (
              <DirectoryView
                directory={state.directory}
                busy={busy}
                onUsePreset={handleUsePreset}
                showToast={showToast}
              />
            )}
            {route === 'gateway' && (
              <GatewayView state={state} showToast={showToast} goRoutes={() => go('routes')} />
            )}
            {route === 'routes' && (
              <RoutesView
                state={state}
                showToast={showToast}
                goKeys={() => go('keys')}
              />
            )}
            {route === 'usage' && (
              <UsageView state={state} goKeys={() => go('keys')} showToast={showToast} />
            )}
            {route === 'settings' && <SettingsView state={state} showToast={showToast} />}
          </div>
        </main>
      </div>

      {keyModal ? (
        <KeyFormModal
          mode={keyModal.mode}
          initial={keyModal.initial}
          providers={state.providers}
          api={window.tokenDeck}
          onClose={() => setKeyModal(null)}
          onSaved={(message) => {
            setKeyModal(null);
            showToast(message);
          }}
        />
      ) : null}

      {confirm ? <ConfirmDialog dialog={confirm} onClose={() => setConfirm(null)} /> : null}

      <div className="toast-viewport" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cx('toast', toast.tone === 'error' ? 'is-error' : 'is-success')}
            role={toast.tone === 'error' ? 'alert' : 'status'}
          >
            <span className="toast-icon" aria-hidden="true">
              {toast.tone === 'error' ? <AlertTriangle size={17} /> : <Check size={17} />}
            </span>
            <span className="toast-message">{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={() => dismissToast(toast.id)}
              aria-label="关闭提示"
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
