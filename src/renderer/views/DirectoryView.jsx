import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Copy,
  Plus,
  Search,
  Sparkles,
  X
} from 'lucide-react';
import { EmptyState, ProviderMark } from '../components.jsx';
import { cx, unwrapResult } from '../lib.js';

const REGIONS = ['全部', '国内', '海外'];

export default function DirectoryView({ directory, busy, onUsePreset, showToast }) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('全部');
  const [noCardOnly, setNoCardOnly] = useState(false);

  const visibleEntries = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return directory.entries.filter((entry) => {
      if (region !== '全部' && entry.region !== region) return false;
      if (noCardOnly && !entry.accessLabel.includes('无需信用卡')) return false;
      if (!normalized) return true;
      return [
        entry.name,
        entry.tagline,
        entry.limitText,
        entry.freeLabel,
        entry.baseUrl,
        ...entry.models
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(normalized));
    });
  }, [directory.entries, query, region, noCardOnly]);

  async function openExternal(url) {
    try {
      const result = await window.tokenDeck.openExternal(url);
      unwrapResult(result, '无法打开外部链接。');
    } catch (error) {
      showToast(error.message || '无法打开外部链接。', 'error');
    }
  }

  async function copy(value, label) {
    try {
      const result = await window.tokenDeck.copyText(value);
      unwrapResult(result, '复制失败。');
      showToast(`已复制${label}。`);
    } catch (error) {
      showToast(error.message || '复制失败。', 'error');
    }
  }

  const hasFilter = query.trim().length > 0 || region !== '全部' || noCardOnly;

  return (
    <div className="view-stack directory-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">FREE API DIRECTORY</p>
          <h1>免费 API 目录</h1>
          <p className="page-desc">
            把社区整理的免费模型入口搬进本机，作为选型的起点；它不是实时行情，也不是额度承诺。
          </p>
        </div>
        <div className="directory-summary-strip">
          <div>
            <strong>{directory.count}</strong>
            <span>条精选快照</span>
          </div>
          <div>
            <strong>{directory.snapshotDate}</strong>
            <span>快照日期</span>
          </div>
          <div>
            <strong>未实测</strong>
            <span>验证状态</span>
          </div>
        </div>
      </header>

      <section className="snapshot-notice" aria-label="快照说明">
        <div className="snapshot-notice-icon" aria-hidden="true">
          <AlertTriangle size={19} />
        </div>
        <div className="snapshot-notice-copy">
          <p>
            <strong>先看边界，再去领取。</strong> 数据来自 {directory.sourceName} 在 {directory.snapshotDate} 的公开目录快照；TokenDeck
            没有逐条实测。模型 ID、限额、是否要绑卡都会变化，请以服务商官网与你的控制台为准。
          </p>
          <p className="snapshot-upstream">{directory.upstreamSummary}</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-small snapshot-source-btn"
          onClick={() => openExternal(directory.sourceUrl)}
        >
          <BookOpen size={15} /> 查看上游目录 <ArrowUpRight size={14} />
        </button>
      </section>

      <section className="directory-toolbar panel" aria-label="目录筛选">
        <div className="search-box">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索服务商、模型、限额或 Base URL…"
            aria-label="搜索免费 API 目录"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
            >
              <X size={15} />
            </button>
          ) : null}
        </div>
        <div className="filter-tabs" role="group" aria-label="按地区筛选">
          {REGIONS.map((entry) => (
            <button
              type="button"
              key={entry}
              className={cx('filter-tab', region === entry && 'is-active')}
              onClick={() => setRegion(entry)}
              aria-pressed={region === entry}
            >
              {entry}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={cx('toggle-filter', noCardOnly && 'is-active')}
          onClick={() => setNoCardOnly((value) => !value)}
          aria-pressed={noCardOnly}
        >
          <span className="toggle-filter-mark" aria-hidden="true" />
          只看目录标注“无需信用卡”
        </button>
      </section>

      <div className="result-line">
        <p className="result-count">
          显示 <strong>{visibleEntries.length}</strong> / {directory.entries.length} 个目录条目
          {hasFilter ? '（已应用筛选）' : ''}
        </p>
        <p className="directory-source-line">
          数据来源：{directory.sourceName} · 时间：{directory.snapshotDate}
        </p>
      </div>

      {visibleEntries.length > 0 ? (
        <section className="directory-grid" aria-label="免费 API 列表">
          {visibleEntries.map((entry) => {
            const canPreset = Boolean(entry.presetId) && entry.compatibility === 'OpenAI 兼容';
            return (
              <article className="directory-card" key={entry.id}>
                <header className="directory-card-head">
                  <ProviderMark provider={{ mark: entry.mark, color: entry.color }} />
                  <div className="directory-card-title">
                    <h2>{entry.name}</h2>
                    <div className="directory-tags">
                      <span className={entry.region === '国内' ? 'is-domestic' : 'is-overseas'}>
                        {entry.region}
                      </span>
                      <span>{entry.accessLabel}</span>
                    </div>
                  </div>
                  <span className="free-badge">{entry.freeLabel}</span>
                </header>

                <p className="directory-tagline">{entry.tagline}</p>

                <dl className="directory-facts">
                  <div>
                    <dt>上下文</dt>
                    <dd>{entry.contextLabel}</dd>
                  </div>
                  <div>
                    <dt>模型数</dt>
                    <dd>{entry.modelCount} 个</dd>
                  </div>
                  <div>
                    <dt>接口协议</dt>
                    <dd>{entry.compatibility}</dd>
                  </div>
                </dl>

                <div className="directory-limit">
                  <span>限额线索</span>
                  <p>{entry.limitText}</p>
                </div>

                {entry.models.length > 0 ? (
                  <div className="directory-models" aria-label="目录示例模型">
                    {entry.models.slice(0, 4).map((model) => (
                      <code key={model}>{model}</code>
                    ))}
                  </div>
                ) : null}

                <div className="directory-url">
                  <span>BASE URL</span>
                  <code title={entry.baseUrl}>{entry.baseUrl}</code>
                  <button
                    type="button"
                    className="icon-button"
                    title="复制 Base URL"
                    aria-label={`复制 ${entry.name} 的 Base URL`}
                    onClick={() => copy(entry.baseUrl, ' Base URL')}
                  >
                    <Copy size={15} />
                  </button>
                </div>

                <footer className="directory-card-actions">
                  <button
                    type="button"
                    className="btn btn-soft btn-small"
                    onClick={() => openExternal(entry.applyUrl)}
                  >
                    <ArrowUpRight size={15} /> 官方领取
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft btn-small"
                    onClick={() => openExternal(entry.moreUrl)}
                  >
                    <BookOpen size={15} /> 上游详情
                  </button>
                  {canPreset ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-small directory-use-btn"
                      onClick={() => onUsePreset(entry)}
                      disabled={Boolean(busy?.preset)}
                    >
                      <Plus size={15} /> 用此预设登记
                    </button>
                  ) : (
                    <span
                      className="directory-no-preset"
                      title={
                        entry.presetId
                          ? '这个条目不是通用 OpenAI 兼容协议，TokenDeck 不代你猜字段。'
                          : '这个条目没有内置协议预设，可复制 Base URL 后手工登记。'
                      }
                    >
                      <Sparkles size={13} /> 暂无可套用预设
                    </span>
                  )}
                </footer>
              </article>
            );
          })}
        </section>
      ) : (
        <section className="panel">
          <EmptyState
            Icon={Search}
            title="目录里没有符合条件的结果"
            text="试试清空搜索，或放宽地区与“无需信用卡”筛选。免费政策由服务商决定，本目录只保留了一份 2026-12-25 的社区快照。"
            action={
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  setQuery('');
                  setRegion('全部');
                  setNoCardOnly(false);
                }}
              >
                清除筛选
              </button>
            }
          />
        </section>
      )}
    </div>
  );
}
