import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Database,
  ExternalLink,
  FileKey2,
  FileText,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  WifiOff
} from 'lucide-react';
import { cx, unwrapResult } from '../lib.js';

export default function SettingsView({ state, showToast }) {
  const { app } = state;
  const [testing, setTesting] = useState(false);
  const [selfTest, setSelfTest] = useState(null);
  const [opening, setOpening] = useState(false);

  async function handleOpenDataDir() {
    if (opening) return;
    setOpening(true);
    try {
      const result = await window.tokenDeck.openDataDir();
      unwrapResult(result, '无法打开数据目录。');
    } catch (error) {
      showToast(error.message || '无法打开数据目录。', 'error');
    } finally {
      setOpening(false);
    }
  }

  async function handleTestDpapi() {
    if (testing) return;
    setTesting(true);
    setSelfTest(null);
    try {
      const result = await window.tokenDeck.testDpapi();
      unwrapResult(result, 'DPAPI 自检失败。');
      setSelfTest({ ok: true, message: result.message || 'DPAPI 加解密自检通过。' });
      showToast('DPAPI 自检通过。');
    } catch (error) {
      const message = error.message || 'DPAPI 自检失败。';
      setSelfTest({ ok: false, message });
      showToast(message, 'error');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="view-stack settings-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">SETTINGS &amp; BOUNDARIES</p>
          <h1>设置与边界</h1>
          <p className="page-desc">
            TokenDeck 不是一个云服务。这个页面交代它把数据放在哪里、用什么保护，以及哪些事情它不会做。
          </p>
        </div>
        <span className="settings-version">v{app.version} · MIT</span>
      </header>

      {!app.dpapiAvailable ? (
        <div className="gateway-error-banner" role="alert">
          <AlertTriangle size={19} />
          <div>
            <strong>Windows DPAPI 现在不可用</strong>
            <p>
              TokenDeck 不会把密钥降级为明文存储。请先在可用的 Windows 桌面会话中运行；如果问题持续，加密保存的密钥将无法读取或新建。
            </p>
          </div>
        </div>
      ) : null}

      <div className="settings-two-col">
        <section className="panel settings-dpapi-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">ENCRYPTION AT REST</p>
              <h3>Windows DPAPI</h3>
            </div>
            <span className={cx('settings-state-pill', app.dpapiAvailable ? 'is-ok' : 'is-bad')}>
              <span className="status-dot" aria-hidden="true" />
              {app.dpapiAvailable ? '可用' : '不可用'}
            </span>
          </header>
          <div className="dpapi-visual">
            <div className="dpapi-shield">
              <ShieldCheck size={42} strokeWidth={1.35} />
            </div>
            <div>
              <p>
                保存 API Key 时，渲染进程只把明文送进主进程一次；主进程调用 Electron <code>safeStorage</code>（Windows
                下由 DPAPI 提供保护）加密，再以密文写盘。
              </p>
              <p>
                密文绑定当前 Windows 用户账户。退出应用后，界面上只留下掩码；显示明文需要主进程临时解密。
              </p>
            </div>
          </div>
          <ul className="settings-check-list">
            <li>
              <Check size={15} /> 不保存任何主密码，也不替 Windows 账户提供额外口令
            </li>
            <li>
              <Check size={15} /> DPAPI 密文不是可移植备份；换电脑或换账户需重新保存 API Key
            </li>
            <li>
              <Check size={15} /> 没有云备份或导出恢复功能；换电脑或换账户后需要重新保存 API Key
            </li>
          </ul>
          <div className="settings-inline-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleTestDpapi}
              disabled={testing || !app.dpapiAvailable}
            >
              <RefreshCw size={15} className={testing ? 'spin' : ''} />
              {testing ? '正在自检…' : '运行 DPAPI 自检'}
            </button>
            <span className="settings-test-hint">只在内存中加解密，不写入文件</span>
          </div>
          {selfTest ? (
            <p className={cx('dpapi-selftest-result', selfTest.ok ? 'is-ok' : 'is-bad')} role="status">
              {selfTest.ok ? <Check size={15} /> : <AlertTriangle size={15} />}
              {selfTest.message}
            </p>
          ) : null}
        </section>

        <section className="panel settings-datadir-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">LOCAL DATA</p>
              <h3>数据目录</h3>
            </div>
            <HardDrive size={20} className="panel-head-icon" />
          </header>
          <p className="gateway-panel-copy">
            所有持久数据都在这个本地文件夹里。TokenDeck 没有云账户，也不会把这份数据上传到任何服务器。
          </p>
          <div className="datadir-path">
            <FolderOpen size={17} aria-hidden="true" />
            <code title={app.dataDir}>{app.dataDir}</code>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleOpenDataDir}
            disabled={opening}
          >
            <ExternalLink size={15} /> {opening ? '正在打开…' : '打开数据目录'}
          </button>
          <div className="datadir-meta">
            <span>平台</span>
            <strong>{app.platform === 'win32' ? 'Windows（桌面）' : app.platform}</strong>
            <span>应用</span>
            <strong>{app.name} v{app.version}</strong>
          </div>
        </section>
      </div>

      <section className="panel data-map-card">
        <header className="panel-head">
          <div>
            <p className="eyebrow">WHAT IS ON DISK</p>
            <h3>落盘了什么</h3>
          </div>
          <Database size={20} className="panel-head-icon" />
        </header>
        <div className="data-map-grid">
          <article className="data-file-card">
            <div className="data-file-icon violet" aria-hidden="true">
              <FileKey2 size={20} />
            </div>
            <div>
              <h4>vault.json</h4>
              <p>
                用 DPAPI 包装后的 API Key 密文、模型名、接口地址、显示名称、测活摘要、余额快照、网关开关、端口与包装后的网关令牌。
              </p>
              <span className="data-file-tag">不保存明文服务商 API Key</span>
            </div>
          </article>
          <article className="data-file-card">
            <div className="data-file-icon blue" aria-hidden="true">
              <FileText size={20} />
            </div>
            <div>
              <h4>usage.json</h4>
              <p>
                最多 200 条经过本地网关的调用元数据：时间、密钥标签、模型、输入/输出 token 数、耗时、成功或失败与错误摘要。
              </p>
              <span className="data-file-tag">不保存提示词与回复正文</span>
            </div>
          </article>
          <article className="data-file-card">
            <div className="data-file-icon amber" aria-hidden="true">
              <WifiOff size={20} />
            </div>
            <div>
              <h4>没有的东西</h4>
              <p>
                没有账号系统、遥测 SDK、崩溃上报、云同步、自动更新或后台轮询。除了你触发的测活、查余额和网关转发，没有隐藏的联网行为。
              </p>
              <span className="data-file-tag">本地优先，不靠云端才能用</span>
            </div>
          </article>
        </div>
      </section>

      <section className="panel boundary-card">
        <header className="panel-head">
          <div>
            <p className="eyebrow">HONEST LIMITS</p>
            <h3>安全边界与已知限制</h3>
          </div>
          <Lock size={20} className="panel-head-icon" />
        </header>
        <div className="boundary-columns">
          <ul>
            <li>
              <strong>只保护静态数据。</strong> 只要应用以你的身份运行，任何能控制这个桌面会话的程序仍可能诱导解密或读到剪贴板；DPAPI 不是恶意软件沙箱。
            </li>
            <li>
              <strong>网关只在本机回环。</strong> 没有公网、局域网监听，也没有 CORS；不要把端口转发到公网。网关令牌只保护本机回环入口。
            </li>
            <li>
              <strong>不会被当作经过审计的密码管理器。</strong> 这是一份 MIT 开源的个人工具，安全结论需要你结合自己的威胁模型判断。
            </li>
          </ul>
          <ul>
            <li>
              <strong>免费目录只是快照。</strong> 目录条目来自 2026-12-25 的社区公开信息，TokenDeck 不实时抓取，也不替你确认是否仍免费。
            </li>
            <li>
              <strong>测活与查余额会真实出网。</strong> 测活会向服务商的 chat completions 端点发一次小请求；查余额只在服务商有明确接口时使用该密钥。
            </li>
            <li>
              <strong>不自动轮换服务商 Key。</strong> 没有后台轮换、泄漏检测、自动切换或重试。网关令牌轮换只管本地入口。
            </li>
          </ul>
        </div>
      </section>

      <footer className="settings-footer">
        <span>
          <KeyRound size={15} /> TokenDeck · 本地优先的 API Key 工作台
        </span>
        <span>数据只在本机 · 以 MIT 许可开源</span>
      </footer>
    </div>
  );
}
