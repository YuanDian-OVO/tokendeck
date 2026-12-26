import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  GitBranch,
  KeyRound,
  Lock,
  Power,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Terminal
} from 'lucide-react';
import { ConfirmDialog } from '../components.jsx';
import { cx, unwrapResult } from '../lib.js';

const EXAMPLE_TABS = [
  { id: 'powershell', label: 'PowerShell' },
  { id: 'python', label: 'Python' },
  { id: 'curl', label: 'cURL' }
];

function buildExample(endpoint, tab) {
  if (tab === 'python') {
    return [
      'from openai import OpenAI',
      '',
      `client = OpenAI(base_url="${endpoint}", api_key="td_你的网关令牌")`,
      'response = client.chat.completions.create(',
      '    model="deepseek-chat",',
      '    messages=[{"role": "user", "content": "你好"}],',
      ')',
      'print(response.choices[0].message.content)'
    ].join('\n');
  }
  if (tab === 'curl') {
    return [
      `curl ${endpoint}/chat/completions \\`,
      '  -H "Authorization: Bearer td_你的网关令牌" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"model":"deepseek-chat","messages":[{"role":"user","content":"你好"}]}\''
    ].join('\n');
  }
  return [
    '$headers = @{ Authorization = "Bearer td_你的网关令牌" }',
    '$body = @{',
    '  model = "deepseek-chat"',
    '  messages = @(@{ role = "user"; content = "你好" })',
    '} | ConvertTo-Json -Depth 5',
    'Invoke-RestMethod -Method Post -Uri "' +
      endpoint +
      '/chat/completions" `',
    '  -Headers $headers -ContentType "application/json" -Body $body'
  ].join('\n');
}

export default function GatewayView({ state, showToast, goRoutes }) {
  const { gateway, keys } = state;
  const [portInput, setPortInput] = useState(String(gateway.configuredPort));
  const [busyAction, setBusyAction] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [exampleTab, setExampleTab] = useState('powershell');

  useEffect(() => {
    setPortInput(String(gateway.configuredPort));
  }, [gateway.configuredPort]);

  const running = gateway.running;
  const failed = gateway.enabled && !running && Boolean(gateway.error);
  const statusTone = running ? 'online' : failed ? 'error' : gateway.enabled ? 'waiting' : 'offline';
  const statusLabel = running ? '运行中' : failed ? '启动失败' : gateway.enabled ? '正在启动' : '已停止';
  const endpoint = `http://127.0.0.1:${gateway.port}/v1`;
  const enabledKeyCount = keys.filter((key) => key.enabled).length;
  const example = buildExample(endpoint, exampleTab);

  async function copy(value, label) {
    try {
      const result = await window.tokenDeck.copyText(value);
      unwrapResult(result, '复制失败。');
      showToast(`已复制${label}。`);
    } catch (error) {
      showToast(error.message || '复制失败。', 'error');
    }
  }

  async function copyGatewayToken() {
    try {
      const result = await window.tokenDeck.copyGatewayToken();
      unwrapResult(result, '复制网关令牌失败。');
      showToast('已复制网关令牌。请把它当作本地密码保管。');
    } catch (error) {
      showToast(error.message || '复制网关令牌失败。', 'error');
    }
  }

  async function handleEnable() {
    if (busyAction) return;
    setBusyAction('toggle');
    try {
      const result = await window.tokenDeck.setGatewayEnabled(true);
      unwrapResult(result, '启动网关失败。');
      const nextState = await window.tokenDeck.getState();
      if (nextState.gateway.error) {
        showToast(nextState.gateway.error, 'error');
      } else {
        showToast(`本地网关已启动：127.0.0.1:${nextState.gateway.port}`);
      }
    } catch (error) {
      showToast(error.message || '启动网关失败。', 'error');
    } finally {
      setBusyAction(null);
    }
  }

  function requestDisable() {
    setConfirm({
      title: '停止本地网关？',
      message: `停止后，正在使用 ${endpoint} 的客户端会立刻失去连接。`,
      detail: '密钥库、余额快照和调用记录不会受影响。',
      confirmLabel: '停止网关',
      tone: 'danger',
      onConfirm: async () => {
        const result = await window.tokenDeck.setGatewayEnabled(false);
        unwrapResult(result, '停止网关失败。');
        showToast('本地网关已停止。');
      }
    });
  }

  function requestRotate() {
    setConfirm({
      title: '轮换网关令牌？',
      message: '旧令牌会立刻失效，所有已经配置的客户端都需要换成新令牌。',
      detail: '轮换只改 TokenDeck 本地网关的访问令牌，不会修改或轮换你的任何服务商 API Key。',
      confirmLabel: '轮换令牌',
      tone: 'danger',
      onConfirm: async () => {
        const result = await window.tokenDeck.rotateGatewayToken();
        unwrapResult(result, '轮换网关令牌失败。');
        showToast('网关令牌已轮换。请复制新令牌并更新客户端。');
      }
    });
  }

  async function handleSavePort(event) {
    event.preventDefault();
    const port = Number(portInput);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      showToast('端口必须是 1024–65535 之间的整数。', 'error');
      return;
    }
    if (port === gateway.configuredPort) {
      showToast('端口没有变化。');
      return;
    }
    setBusyAction('port');
    try {
      const result = await window.tokenDeck.setGatewayPort(port);
      unwrapResult(result, '保存端口失败。');
      const nextState = await window.tokenDeck.getState();
      if (nextState.gateway.error) {
        showToast(nextState.gateway.error, 'error');
      } else if (nextState.gateway.running) {
        showToast(`端口已保存，网关已在新端口 ${port} 重新监听。`);
      } else {
        showToast('端口已保存；启动网关时生效。');
      }
    } catch (error) {
      showToast(error.message || '保存端口失败。', 'error');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="view-stack gateway-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">LOCAL GATEWAY</p>
          <h1>统一调用入口</h1>
          <p className="page-desc">
            把启用中的密钥接到一个仅本机可访问的 OpenAI 兼容端点上。应用只认这个地址，不用到处粘贴服务商原始 Key。
          </p>
        </div>
        <span className={cx('gateway-status-pill', statusTone)}>
          <span className="status-dot" aria-hidden="true" />
          {statusLabel}
        </span>
      </header>

      <section className={cx('gateway-hero', running && 'is-running', failed && 'is-failed')}>
        <div className="gateway-hero-main">
          <p className="eyebrow">YOUR LOCAL ENDPOINT</p>
          <div className="gateway-endpoint">
            <code>{endpoint}</code>
            <button
              type="button"
              className="icon-button on-dark"
              title="复制 Base URL"
              aria-label="复制网关 Base URL"
              onClick={() => copy(endpoint, '网关 Base URL')}
            >
              <Copy size={16} />
            </button>
          </div>
          <p className="gateway-hero-copy">
            {running
              ? '网关正在本机回环地址上监听。请把支持 OpenAI 兼容接口的客户端的 Base URL 换成上面的地址。'
              : failed
                ? '端口可能被占用，或启动时遇到系统错误。修复后点“重试启动”；详细信息见下方。'
                : '网关尚未监听。启动后只在本机回环地址上接收请求，不会监听局域网网卡或暴露到公网。'}
          </p>

          <div className="gateway-token-bar">
            <div className="gateway-token-info">
              <span>
                <Lock size={13} /> 网关令牌
              </span>
              <code>{gateway.tokenMasked}</code>
            </div>
            <button
              type="button"
              className="btn on-dark-soft btn-small"
              onClick={copyGatewayToken}
              title="复制明文网关令牌到剪贴板"
            >
              <Copy size={15} /> 复制令牌
            </button>
            <button
              type="button"
              className="btn on-dark-soft btn-small"
              onClick={requestRotate}
            >
              <RefreshCw size={15} /> 轮换
            </button>
          </div>
        </div>

        <div className="gateway-hero-side" aria-hidden="true">
          <div className="gateway-signal signal-one" />
          <div className="gateway-signal signal-two" />
          <div className="gateway-signal signal-three" />
          <div className="gateway-lock-disc">
            <ShieldCheck size={54} strokeWidth={1.25} />
          </div>
          <span className="gateway-badge badge-top">127.0.0.1 ONLY</span>
          <span className="gateway-badge badge-bottom">BEARER AUTH</span>
        </div>
      </section>

      {gateway.error ? (
        <div className="gateway-error-banner" role="alert">
          <AlertTriangle size={19} />
          <div>
            <strong>网关现在不可用</strong>
            <p>{gateway.error}</p>
          </div>
        </div>
      ) : null}

      {running && enabledKeyCount === 0 ? (
        <div className="gateway-note-banner">
          <AlertTriangle size={18} />
          <p>网关已经监听，但还没有启用中的密钥。此时请求会被拒绝，请先去密钥工作台登记并启用至少一把密钥。</p>
        </div>
      ) : null}

      <section className="gateway-controls panel">
        <div className="gateway-control-copy">
          <h3>运行控制</h3>
          <p>
            {running
              ? `正在监听 127.0.0.1:${gateway.port}。下游可能需要重启或重新读取配置才会发现端点变化。`
              : failed
                ? '状态已保存为启用，但监听没有成功。确认端口空闲后重试启动。'
                : '启动后默认只监听 127.0.0.1。测活、余额查询仍使用直连服务商的真实接口。'}
          </p>
        </div>
        <div className="gateway-control-actions">
          {running ? (
            <button type="button" className="btn btn-secondary" onClick={requestDisable} disabled={Boolean(busyAction)}>
              <Power size={16} /> 停止网关
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={handleEnable} disabled={Boolean(busyAction)}>
              <Power size={16} /> {busyAction === 'toggle' ? '正在启动…' : failed ? '重试启动' : '启动网关'}
            </button>
          )}
          <code className="gateway-live-hint">
            {running ? `http://127.0.0.1:${gateway.port}` : '当前没有在监听'}
          </code>
        </div>
      </section>

      <div className="gateway-two-col">
        <section className="panel gateway-setting-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">LISTEN ADDRESS</p>
              <h3>监听设置</h3>
            </div>
            <span className="snapshot-badge">仅回环地址</span>
          </header>
          <p className="gateway-panel-copy">
            地址固定为 127.0.0.1，不能通过 TokenDeck 改成 0.0.0.0 或局域网地址。修改端口会自动重启已经在运行的网关。
          </p>
          <form className="port-form" onSubmit={handleSavePort}>
            <label htmlFor="gateway-port">本地端口</label>
            <div className="port-input-row">
              <input
                id="gateway-port"
                type="number"
                inputMode="numeric"
                min={1024}
                max={65535}
                step={1}
                value={portInput}
                onChange={(event) => setPortInput(event.target.value)}
                disabled={Boolean(busyAction)}
              />
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={Boolean(busyAction) || portInput === String(gateway.configuredPort)}
              >
                <Save size={15} /> {busyAction === 'port' ? '正在保存…' : '保存端口'}
              </button>
            </div>
            <small>允许 1024–65535。若端口被占用，状态会显示错误且不会自动切换端口。</small>
          </form>
        </section>

        <section className="panel gateway-endpoints-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">OPENAI-COMPATIBLE</p>
              <h3>支持的接口</h3>
            </div>
            <Server size={20} className="panel-head-icon" />
          </header>
          <ul className="endpoint-list">
            <li>
              <span className="endpoint-method get">GET</span>
              <code>/health</code>
              <span>健康检查 · 不需要令牌</span>
            </li>
            <li>
              <span className="endpoint-method get">GET</span>
              <code>/v1/models</code>
              <span>已启用的直连模型与组合路由别名</span>
            </li>
            <li>
              <span className="endpoint-method post">POST</span>
              <code>/v1/chat/completions</code>
              <span>普通响应与 SSE 流式转发</span>
            </li>
          </ul>
          <p className="gateway-panel-copy">
            普通模型名会匹配第一把启用且包含该模型的密钥，失败不会自动换 Key。只有显式使用{' '}
            <code>combo:名称</code> 时，才按组合路由中配置的密钥和模型顺序尝试，并在失败时切换下一段。
          </p>
          <button type="button" className="text-button gateway-routes-link" onClick={goRoutes}>
            <GitBranch size={14} /> 配置组合路由 <ArrowRight size={14} />
          </button>
        </section>
      </div>

      <section className="panel code-examples-card">
        <header className="panel-head">
          <div>
            <p className="eyebrow">QUICK START</p>
            <h3>接入示例</h3>
          </div>
          <div className="example-tabs" role="tablist" aria-label="示例语言">
            {EXAMPLE_TABS.map((entry) => (
              <button
                type="button"
                role="tab"
                aria-selected={exampleTab === entry.id}
                key={entry.id}
                className={cx('example-tab', exampleTab === entry.id && 'is-active')}
                onClick={() => setExampleTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </header>
        <div className="code-block-wrap">
          <div className="code-block-top">
            <span>
              <Terminal size={14} /> 示例占位：td_你的网关令牌
            </span>
            <button
              type="button"
              className="btn on-dark-soft btn-small"
              onClick={() => copy(example, `${EXAMPLE_TABS.find((entry) => entry.id === exampleTab)?.label} 示例`)}
            >
              <Copy size={14} /> 复制示例
            </button>
          </div>
          <pre>
            <code>{example}</code>
          </pre>
        </div>
        <p className="code-examples-foot">
          把示例里的令牌换成你刚复制的网关令牌。model 通常填已登记的模型 ID；需要按顺序自动故障转移时，改填组合路由页给出的{' '}
          <code>combo:名称</code>。model 是必填的，不填不会替你猜。
        </p>
      </section>

      <aside className="gateway-boundary">
        <div>
          <ShieldCheck size={18} aria-hidden="true" />
          <strong>它不做什么</strong>
        </div>
        <ul>
          <li>只有显式使用 combo: 路由才按顺序做故障转移；不是多 Key 池负载均衡，也不会在普通模型名下自动换 Key 或对同一段自动重试。</li>
          <li>只在尚未向客户端提交正文前切换；一旦已输出正文，后续流中断不会重放请求。</li>
          <li>没有 CORS 公共 API，不暴露局域网或公网，也不保存请求与响应正文。</li>
          <li>不管理上游计费；调用记录只是本机对经过网关的请求做的本地统计。</li>
        </ul>
      </aside>

      {confirm ? <ConfirmDialog dialog={confirm} onClose={() => setConfirm(null)} /> : null}
    </div>
  );
}
