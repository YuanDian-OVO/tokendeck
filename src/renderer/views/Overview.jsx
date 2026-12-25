import { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  Plus,
  Server,
  ShieldCheck
} from 'lucide-react';
import { EmptyState, ProviderMark } from '../components.jsx';
import {
  cx,
  formatCompactNumber,
  formatNumber,
  getKeyStatus
} from '../lib.js';

export default function Overview({ state, go, onAddKey, onCopyText }) {
  const { keys, gateway, directory, usage, providers } = state;
  const providersById = useMemo(
    () => Object.fromEntries(providers.map((provider) => [provider.id, provider])),
    [providers]
  );
  const enabledCount = keys.filter((key) => key.enabled).length;
  const testedCount = keys.filter((key) => key.lastCheck).length;
  const okCount = keys.filter((key) => key.enabled && key.lastCheck?.ok).length;
  const summary = usage.summary;
  const totalTokens = summary.totalTokens || 0;
  const gatewayBase = `http://127.0.0.1:${gateway.port}`;
  const gatewayRunning = gateway.running;
  const gatewayLabel = gatewayRunning ? '在线' : gateway.enabled ? '等待启动' : '已停用';
  const gatewayHint = gatewayRunning
    ? `${gateway.host}:${gateway.port} · 仅本机`
    : gateway.enabled
      ? '尚未监听，请检查网关状态'
      : '启用后监听 127.0.0.1，不暴露局域网';

  const statCards = [
    {
      icon: KeyRound,
      tone: 'violet',
      label: '已登记密钥',
      value: formatNumber(keys.length),
      hint: `启用 ${enabledCount} 把 · 共 ${keys.length} 把`
    },
    {
      icon: Activity,
      tone: 'green',
      label: '测活通过',
      value: formatNumber(okCount),
      hint: testedCount > 0 ? `已测试 ${testedCount} 把` : '还没有测活记录'
    },
    {
      icon: Server,
      tone: gatewayRunning ? 'blue' : 'slate',
      label: '本地统一入口',
      value: gatewayLabel,
      hint: gatewayHint,
      small: true
    },
    {
      icon: BarChart3,
      tone: 'amber',
      label: '累计调用',
      value: formatCompactNumber(summary.totalCalls || 0),
      hint: totalTokens ? `合计 ${formatNumber(totalTokens)} tokens` : '仅记录经过本地网关的调用'
    }
  ];

  return (
    <div className="view-stack overview-view">
      <section className="hero">
        <div className="hero-copy">
          <p className="hero-kicker">
            <span className="hero-kicker-dot" aria-hidden="true" />
            LOCAL-FIRST KEY OPERATIONS
          </p>
          <h2>
            把散落的 API Key，
            <br />
            收进一个<span className="hero-emphasis">本地保险库</span>。
          </h2>
          <p className="hero-desc">
            登记、加密、测活、查余额、复制和调用，都从这台 Windows 电脑出发。没有云账户，也没有隐藏的同步。
          </p>
          <div className="hero-actions">
            <button type="button" className="btn hero-btn-primary" onClick={onAddKey}>
              <Plus size={17} />
              {keys.length ? '新增密钥' : '登记第一把密钥'}
            </button>
            <button type="button" className="btn hero-btn-ghost" onClick={() => go('directory')}>
              <BookOpen size={16} />
              逛逛免费 API 目录
            </button>
          </div>
          <div className="hero-footnotes">
            <span>
              <ShieldCheck size={14} /> Windows DPAPI
            </span>
            <span>
              <Lock size={14} /> 数据只在本机
            </span>
            <span>v{state.app.version} · MIT</span>
          </div>
        </div>

        <div className="hero-art" aria-hidden="true">
          <div className="hero-orbit orbit-a" />
          <div className="hero-orbit orbit-b" />
          <div className="hero-orbit orbit-c" />
          <div className="hero-core">
            <KeyRound size={74} strokeWidth={1.25} />
          </div>
          <span className="hero-float float-a">
            <ShieldCheck size={14} /> Windows DPAPI
          </span>
          <span className="hero-float float-b">
            <Server size={14} /> 127.0.0.1
          </span>
          <span className="hero-float float-c">
            <Lock size={14} /> 无云同步
          </span>
          <div className="hero-stamp">
            <span>LOCAL</span>
            <strong>ONLY</strong>
          </div>
        </div>
      </section>

      <section className="stat-grid" aria-label="关键指标">
        {statCards.map(({ icon: Icon, tone, label, value, hint, small }) => (
          <article className="stat-card" key={label}>
            <div className={cx('stat-icon', tone)} aria-hidden="true">
              <Icon size={19} strokeWidth={1.9} />
            </div>
            <div className="stat-body">
              <p className="stat-label">{label}</p>
              <p className={cx('stat-value', small && 'is-small')}>{value}</p>
              <p className="stat-hint" title={hint}>
                {hint}
              </p>
            </div>
          </article>
        ))}
      </section>

      <section className="panel keys-preview-panel">
        <header className="panel-head">
          <div>
            <p className="eyebrow">KEY VAULT</p>
            <h3>密钥速览</h3>
          </div>
          <button type="button" className="text-button" onClick={() => go('keys')}>
            全部密钥 <ArrowRight size={15} />
          </button>
        </header>

        {keys.length === 0 ? (
          <EmptyState
            Icon={KeyRound}
            compact
            title="保险库还是空的"
            text="先登记一把 API Key。它会被 Windows DPAPI 加密后写进本机的 vault.json。"
            action={
              <button type="button" className="btn btn-primary btn-small" onClick={onAddKey}>
                <Plus size={15} /> 登记第一把密钥
              </button>
            }
          />
        ) : (
          <div className="preview-list">
            {keys.slice(0, 4).map((item) => {
              const provider = providersById[item.providerId] || {
                mark: '??',
                color: '#6f7185',
                shortName: item.providerId,
                name: item.providerId
              };
              const status = getKeyStatus(item);
              return (
                <button
                  type="button"
                  className="preview-row"
                  key={item.id}
                  onClick={() => go('keys')}
                  title="打开密钥工作台"
                >
                  <ProviderMark provider={provider} small />
                  <span className="preview-row-main">
                    <strong>{item.label}</strong>
                    <small>
                      {provider.shortName || provider.name} · {item.maskedKey}
                    </small>
                  </span>
                  <span className={cx('preview-status', status.tone)}>
                    <span className="status-dot" aria-hidden="true" />
                    {status.label}
                  </span>
                  <ChevronRight size={16} className="preview-chevron" />
                </button>
              );
            })}
            {keys.length > 4 ? <p className="preview-more">还有 {keys.length - 4} 把密钥在密钥工作台。</p> : null}
          </div>
        )}

        <div className="workflow-strip" aria-label="基本流程">
          <div className="workflow-step">
            <span>01</span>
            <strong>登记</strong>
            <small>DPAPI 加密后落盘</small>
          </div>
          <ChevronRight size={16} aria-hidden="true" />
          <div className="workflow-step">
            <span>02</span>
            <strong>测活</strong>
            <small>发一次真实的小请求</small>
          </div>
          <ChevronRight size={16} aria-hidden="true" />
          <div className="workflow-step">
            <span>03</span>
            <strong>使用</strong>
            <small>复制，或走本地网关</small>
          </div>
        </div>
      </section>

      <div className="overview-grid">
        <section className="panel gateway-mini-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">LOCAL GATEWAY</p>
              <h3>统一调用入口</h3>
            </div>
            <span className={cx('mini-status', gatewayRunning ? 'online' : gateway.enabled ? 'waiting' : 'offline')}>
              <span className="status-dot" aria-hidden="true" />
              {gatewayLabel}
            </span>
          </header>
          {gatewayRunning ? (
            <div className="endpoint-box">
              <code>{gatewayBase}/v1</code>
              <button
                type="button"
                className="icon-button"
                title="复制 Base URL"
                aria-label="复制网关 Base URL"
                onClick={() => onCopyText(`${gatewayBase}/v1`, '网关 Base URL')}
              >
                <Copy size={15} />
              </button>
            </div>
          ) : (
            <div className="mini-offline-note">
              <p>
                网关当前没有监听本机端口。统一入口是本机 OpenAI 兼容端点，只接受 TokenDeck 网关令牌，默认地址为 127.0.0.1:8787。
              </p>
            </div>
          )}
          {gateway.error ? (
            <p className="mini-warning">
              <AlertTriangle size={14} /> {gateway.error}
            </p>
          ) : null}
          <div className="mini-foot">
            <span>{gatewayRunning ? '仅 127.0.0.1 · Bearer 鉴权' : '不暴露到局域网或公网'}</span>
            <button type="button" className="text-button" onClick={() => go('gateway')}>
              {gatewayRunning ? '管理网关' : '前往设置'} <ArrowRight size={15} />
            </button>
          </div>
        </section>

        <section className="panel directory-mini-panel">
          <header className="panel-head">
            <div>
              <p className="eyebrow">FREE API DIRECTORY</p>
              <h3>免费 API 目录</h3>
            </div>
            <span className="snapshot-badge">未实测快照</span>
          </header>
          <div className="directory-mini-number">
            <strong>{directory.count}</strong>
            <span>个目录条目，等你按需查看</span>
          </div>
          <p className="directory-mini-copy">
            来自 {directory.sourceName} 的社区快照（{directory.snapshotDate}）。免费政策变化很快，请只把它当作线索。
          </p>
          <div className="mini-chips">
            {directory.entries.slice(0, 3).map((entry) => (
              <span key={entry.id}>{entry.name}</span>
            ))}
            <span>+{Math.max(0, directory.count - 3)}</span>
          </div>
          <div className="mini-foot">
            <span>来源公开 · 未逐条实测</span>
            <button type="button" className="text-button" onClick={() => go('directory')}>
              浏览目录 <ArrowRight size={15} />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
