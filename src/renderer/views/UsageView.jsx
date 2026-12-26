import { Fragment, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Coins,
  GitBranch,
  Trash2,
  Wallet
} from 'lucide-react';
import { ConfirmDialog, EmptyState, ProviderMark } from '../components.jsx';
import {
  cx,
  formatCompactNumber,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatShortTime,
  localDayKey,
  unwrapResult
} from '../lib.js';

function buildLastDays(calls) {
  const now = new Date();
  const days = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    days.push({
      key: localDayKey(date),
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      calls: 0,
      tokens: 0
    });
  }
  const byDay = new Map(days.map((day) => [day.key, day]));
  for (const call of calls) {
    const day = byDay.get(localDayKey(call.at));
    if (day) {
      day.calls += 1;
      if (Number.isFinite(call.totalTokens)) day.tokens += call.totalTokens;
    }
  }
  return days;
}

export default function UsageView({ state, goKeys, showToast }) {
  const [confirm, setConfirm] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const { usage, keys, providers } = state;
  const { summary, calls } = usage;
  const providersById = useMemo(
    () => Object.fromEntries(providers.map((provider) => [provider.id, provider])),
    [providers]
  );
  const days = useMemo(() => buildLastDays(calls), [calls]);
  const maxCalls = Math.max(1, ...days.map((day) => day.calls));
  const successRate =
    summary.totalCalls > 0 ? Math.round((summary.okCalls / summary.totalCalls) * 100) : null;
  const snapshots = keys.filter((key) => key.lastQuota);
  const visibleCalls = expanded ? calls : calls.slice(0, 20);

  function requestClear() {
    setConfirm({
      title: '清空本机调用记录？',
      message: `将删除 usage.json 里保留的 ${summary.totalCalls} 条网关调用元数据（模型、token 数、耗时等）。`,
      detail: '不会删除密钥、余额快照，也不会影响服务商侧账单。此操作不可撤销。',
      confirmLabel: '清空记录',
      tone: 'danger',
      onConfirm: async () => {
        const result = await window.tokenDeck.clearUsage();
        unwrapResult(result, '清空调用记录失败。');
        setExpanded(false);
        showToast('本机调用记录已清空。');
      }
    });
  }

  return (
    <div className="view-stack usage-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">USAGE &amp; BALANCE</p>
          <h1>用量与余额</h1>
          <p className="page-desc">
            看本机网关最近 200 次调用的元数据，以及各把密钥上次向服务商查询到的余额快照。组合路由请求还会列出实际尝试过的每一段及其结果。
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={requestClear}
            disabled={summary.totalCalls === 0}
          >
            <Trash2 size={15} /> 清空记录
          </button>
        </div>
      </header>

      <section className="usage-stat-grid" aria-label="调用概览">
        <article className="usage-stat-card">
          <div className="stat-icon violet" aria-hidden="true">
            <Activity size={19} />
          </div>
          <p className="stat-label">网关调用</p>
          <p className="usage-stat-value">
            {formatNumber(summary.totalCalls)}
            <span>次</span>
          </p>
          <p className="stat-hint">
            成功 {formatNumber(summary.okCalls)} · 失败 {formatNumber(summary.failedCalls)}
            {summary.recoveredCalls > 0 ? ` · 切换恢复 ${formatNumber(summary.recoveredCalls)}` : ''}
          </p>
        </article>
        <article className="usage-stat-card">
          <div className="stat-icon green" aria-hidden="true">
            <CheckCircle2 size={19} />
          </div>
          <p className="stat-label">成功率</p>
          <p className="usage-stat-value">
            {successRate === null ? '—' : successRate}
            {successRate === null ? null : <span>%</span>}
          </p>
          <p className="stat-hint">{successRate === null ? '还没有网关调用' : '按本机成功 / 总调用计算'}</p>
        </article>
        <article className="usage-stat-card">
          <div className="stat-icon amber" aria-hidden="true">
            <Coins size={19} />
          </div>
          <p className="stat-label">Token 合计</p>
          <p className="usage-stat-value">{formatCompactNumber(summary.totalTokens)}</p>
          <p className="stat-hint">
            输入 {formatNumber(summary.promptTokens)} · 输出 {formatNumber(summary.completionTokens)}
          </p>
        </article>
        <article className="usage-stat-card">
          <div className="stat-icon blue" aria-hidden="true">
            <BarChart3 size={19} />
          </div>
          <p className="stat-label">最近一次调用</p>
          <p className="usage-stat-value is-time">
            {summary.lastCallAt ? formatShortTime(summary.lastCallAt) : '—'}
          </p>
          <p className="stat-hint">
            {summary.lastCallAt ? '仅记录经过本地网关的请求' : '去网关页启动统一入口'}
          </p>
        </article>
      </section>

      <div className="usage-two-col">
        <section className="panel usage-chart-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">LAST 7 DAYS</p>
              <h3>最近 7 天调用量</h3>
            </div>
            <span className="snapshot-badge">本机网关 · 非账单</span>
          </header>
          <div
            className="usage-chart"
            role="img"
            aria-label={`最近 7 天共 ${calls.length} 条保留记录；最高单日 ${Math.max(
              ...days.map((day) => day.calls)
            )} 次调用。`}
          >
            <div className="chart-grid-lines" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
            {days.map((day) => (
              <div className="chart-col" key={day.key} title={`${day.key}：${day.calls} 次调用，${formatNumber(day.tokens)} tokens`}>
                <div className="chart-bar-area">
                  <span className="chart-value">{day.calls > 0 ? day.calls : ''}</span>
                  <div
                    className={cx('chart-bar', day.calls === 0 && 'is-empty')}
                    style={{ height: day.calls > 0 ? `${Math.max(10, Math.round((day.calls / maxCalls) * 100))}%` : '0%' }}
                  />
                </div>
                <span className="chart-day">{day.label}</span>
              </div>
            ))}
          </div>
          <p className="chart-caption">
            柱高按调用次数显示，悬停可看日期与 token。只统计经过本地网关的请求，最多保留最近 200 条；这不是服务商账单。
          </p>
        </section>

        <section className="panel balance-snapshots-card">
          <header className="panel-head">
            <div>
              <p className="eyebrow">BALANCE SNAPSHOTS</p>
              <h3>余额快照</h3>
            </div>
            <button type="button" className="text-button" onClick={goKeys}>
              去密钥工作台 <ArrowRight size={15} />
            </button>
          </header>
          {snapshots.length === 0 ? (
            <EmptyState
              Icon={Wallet}
              compact
              title="还没有余额快照"
              text="前往密钥工作台，对支持余额查询的服务商点“查余额”。TokenDeck 只会保存服务商返回的金额字段和查询时间。"
            />
          ) : (
            <div className="balance-snapshot-list">
              {snapshots.map((item) => {
                const provider = providersById[item.providerId] || {
                  mark: '??',
                  color: '#6f7185',
                  name: item.providerId,
                  shortName: item.providerId
                };
                const quota = item.lastQuota;
                return (
                  <div className="balance-snapshot-row" key={item.id}>
                    <ProviderMark provider={provider} small />
                    <div className="balance-snapshot-main">
                      <strong>{item.label}</strong>
                      <small>{provider.shortName || provider.name}</small>
                    </div>
                    <div className="balance-snapshot-value">
                      {quota.ok ? (
                        <strong title={quota.summary || ''}>{quota.summary || '已返回金额字段'}</strong>
                      ) : (
                        <span className="is-failed">查询未成功</span>
                      )}
                      <small title={formatDateTime(quota.checkedAt)}>{formatShortTime(quota.checkedAt)}</small>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="panel calls-card">
        <header className="panel-head">
          <div>
            <p className="eyebrow">LOCAL CALL LOG</p>
            <h3>网关调用记录</h3>
          </div>
          <div className="calls-head-meta">
            {summary.routeCalls > 0 ? (
              <span className="calls-retention calls-route-summary">
                <GitBranch size={12} /> 组合路由 {formatNumber(summary.routeCalls)} 次 · 切换后成功{' '}
                {formatNumber(summary.recoveredCalls || 0)} 次
              </span>
            ) : null}
            <span className="calls-retention">
              保留 {formatNumber(summary.callsRetained || 0)} / {formatNumber(summary.callsLimit || 200)}
            </span>
          </div>
        </header>
        {calls.length === 0 ? (
          <EmptyState
            Icon={Activity}
            title="还没有网关调用"
            text="启动本地网关，把应用的 OpenAI Base URL 指向它。之后每次经过网关的请求都会在这里留下模型、token、耗时与成功状态；请求正文不会落盘。"
            action={
              <button type="button" className="btn btn-secondary btn-small" onClick={goKeys}>
                查看我的密钥 <ArrowRight size={15} />
              </button>
            }
          />
        ) : (
          <>
            <div className="calls-table-wrap">
              <table className="calls-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>密钥 / 服务商</th>
                    <th>模型</th>
                    <th>Tokens</th>
                    <th title="总耗时 = 请求总时长（路由为多次尝试合计）；下方拆分上游等待、压缩与本地处理">耗时</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCalls.map((call) => {
                    const attempts = Array.isArray(call.attempts) ? call.attempts : [];
                    const routed = Boolean(call.routeName) || attempts.length > 0;
                    return (
                      <Fragment key={call.id}>
                        <tr>
                          <td className="calls-time" title={formatDateTime(call.at)}>
                            {formatShortTime(call.at)}
                          </td>
                          <td>
                            <strong>{call.keyLabel || '未匹配到密钥'}</strong>
                            <small>{call.providerId || '—'}</small>
                          </td>
                          <td>
                            <code className="calls-model">{call.model || '—'}</code>
                            {call.stream ? <span className="stream-badge">流式</span> : null}
                            {routed ? (
                              <span className="stream-badge route-call-badge">
                                <GitBranch size={10} /> {attempts.length} 次尝试
                              </span>
                            ) : null}
                          </td>
                          <td className="calls-tokens">
                            {call.totalTokens === null || call.totalTokens === undefined ? (
                              <span className="is-muted">—</span>
                            ) : (
                              <>
                                <strong>{formatNumber(call.totalTokens)}</strong>
                                <small>
                                  入 {call.promptTokens ?? '—'} / 出 {call.completionTokens ?? '—'}
                                </small>
                              </>
                            )}
                          </td>
                          <td className="calls-duration">
                            <span>{formatDuration(call.durationMs)}</span>
                            {call.upstreamMs !== null && call.upstreamMs !== undefined ? (
                              <small className="call-timing-breakdown">
                                上游 {formatDuration(call.upstreamMs)}
                                {call.compressionMs > 0
                                  ? ` · 压缩 ${formatDuration(call.compressionMs)}`
                                  : ''}
                                {call.overheadMs !== null && call.overheadMs !== undefined
                                  ? ` · 本地 ${formatDuration(call.overheadMs)}`
                                  : ''}
                              </small>
                            ) : null}
                          </td>
                          <td>
                            <span className={cx('call-result', call.ok ? 'is-ok' : 'is-fail')} title={call.error || ''}>
                              {call.ok ? '成功' : '失败'}
                            </span>
                            {!call.ok && call.httpStatus ? (
                              <small className="call-http-status">HTTP {call.httpStatus}</small>
                            ) : null}
                          </td>
                        </tr>
                        {attempts.length > 0 ? (
                          <tr className="call-attempts-row">
                            <td colSpan={6}>
                              <div className="call-attempts-panel">
                                <div className="call-attempts-heading">
                                  <span>
                                    <GitBranch size={12} /> 实际尝试顺序
                                  </span>
                                  <small>
                                    {attempts.length > 1
                                      ? call.ok
                                        ? `经过 ${attempts.length} 次尝试后成功`
                                        : `${attempts.length} 次尝试均未成功`
                                      : '只尝试了第 1 段'}
                                    {!call.ok && call.error ? ` · ${call.error}` : ''}
                                  </small>
                                </div>
                                <ol className="call-attempt-list">
                                  {attempts.map((attempt, index) => (
                                    <li
                                      className={cx('call-attempt', attempt.ok ? 'is-ok' : 'is-fail')}
                                      key={`${call.id}:attempt:${index}`}
                                    >
                                      <span className="call-attempt-index">{index + 1}</span>
                                      <span className="call-attempt-state">
                                        {attempt.ok ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                                        {attempt.ok ? '成功' : '失败'}
                                      </span>
                                      <span className="call-attempt-target">
                                        <strong>{attempt.keyLabel || '未知密钥'}</strong>
                                        <small>{attempt.providerId || '未知服务商'}</small>
                                      </span>
                                      <code>{attempt.model || '—'}</code>
                                      <span className="call-attempt-meta">
                                        {attempt.httpStatus ? `HTTP ${attempt.httpStatus}` : '无 HTTP 状态'}
                                        {attempt.durationMs === null ? '' : ` · ${formatDuration(attempt.durationMs)}`}
                                        {attempt.compressed
                                          ? ` · 压缩 ${formatNumber(attempt.contextBeforeChars || 0)} → ${formatNumber(attempt.contextAfterChars || 0)} 字符`
                                          : ''}
                                        {attempt.upstreamMs !== null && attempt.upstreamMs !== undefined
                                          ? ` · 上游 ${formatDuration(attempt.upstreamMs)}`
                                          : ''}
                                        {attempt.compressionMs !== null &&
                                        attempt.compressionMs !== undefined
                                          ? ` · 压缩 ${formatDuration(attempt.compressionMs)}`
                                          : ''}
                                      </span>
                                      <span className="call-attempt-error" title={attempt.error || ''}>
                                        {attempt.ok ? '上游已返回成功响应' : attempt.error || '未记录失败原因'}
                                      </span>
                                    </li>
                                  ))}
                                </ol>
                                <p className="call-attempts-note">
                                  每一段都使用该段自己的密钥与模型；失败前的上游请求可能已经计费。总耗时下方的“上游”为各次等待合计，“本地”为其余本地处理，“压缩”单独列出。这里只记录元数据，不含提示词或回复正文。
                                </p>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {calls.length > 20 ? (
              <div className="calls-table-foot">
                <span>只保留元数据；提示词与回复正文不会写入 usage.json。</span>
                <button type="button" className="text-button" onClick={() => setExpanded((value) => !value)}>
                  {expanded ? '收起，只看最近 20 条' : `展开全部 ${calls.length} 条`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {confirm ? <ConfirmDialog dialog={confirm} onClose={() => setConfirm(null)} /> : null}
    </div>
  );
}
