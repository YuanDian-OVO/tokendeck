import { useMemo, useState } from 'react';
import {
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  X
} from 'lucide-react';
import { EmptyState, KeyCard } from '../components.jsx';
import { cx } from '../lib.js';

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'ok', label: '可用' },
  { id: 'issue', label: '异常' },
  { id: 'untested', label: '未测试' },
  { id: 'disabled', label: '已停用' }
];

function categoryOf(item) {
  if (!item.enabled) return 'disabled';
  if (!item.lastCheck) return 'untested';
  return item.lastCheck.ok ? 'ok' : 'issue';
}

export default function KeysView({
  state,
  busy,
  onAddKey,
  onCheck,
  onQuota,
  onToggle,
  onEdit,
  onDelete,
  showToast
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');

  const providersById = useMemo(
    () => Object.fromEntries(state.providers.map((provider) => [provider.id, provider])),
    [state.providers]
  );

  const counts = useMemo(() => {
    const result = { all: state.keys.length, ok: 0, issue: 0, untested: 0, disabled: 0 };
    for (const item of state.keys) result[categoryOf(item)] += 1;
    return result;
  }, [state.keys]);

  const visibleKeys = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const list = state.keys.filter((item) => {
      if (filter !== 'all' && categoryOf(item) !== filter) return false;
      if (!normalized) return true;
      const provider = providersById[item.providerId];
      return [item.label, item.providerId, provider?.name, provider?.shortName, item.baseUrl, ...item.models]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(normalized));
    });
    return [...list].sort((a, b) => {
      if (sort === 'label') return a.label.localeCompare(b.label, 'zh-CN');
      if (sort === 'provider') {
        return (providersById[a.providerId]?.name || a.providerId).localeCompare(
          providersById[b.providerId]?.name || b.providerId,
          'zh-CN'
        );
      }
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [state.keys, providersById, query, filter, sort]);

  const hasAnyKeys = state.keys.length > 0;
  const hasActiveFilter = filter !== 'all' || query.trim().length > 0;

  return (
    <div className="view-stack keys-view">
      <header className="page-head">
        <div>
          <p className="eyebrow">KEY WORKBENCH</p>
          <h1>密钥工作台</h1>
          <p className="page-desc">
            所有密钥只在这里以密文落盘。测活与查余额会带着对应密钥向服务商发一次真实请求。
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={onAddKey}>
            <Plus size={17} /> 新增密钥
          </button>
        </div>
      </header>

      {hasAnyKeys ? (
        <>
          <section className="key-toolbar panel" aria-label="筛选与排序">
            <div className="search-box">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索名称、服务商、模型或接口地址…"
                aria-label="搜索密钥"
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
            <div className="filter-tabs" role="group" aria-label="按状态筛选">
              {FILTERS.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={cx('filter-tab', filter === entry.id && 'is-active')}
                  onClick={() => setFilter(entry.id)}
                  aria-pressed={filter === entry.id}
                >
                  {entry.label}
                  <span>{counts[entry.id]}</span>
                </button>
              ))}
            </div>
            <div className="sort-box">
              <label htmlFor="keys-sort">排序</label>
              <select id="keys-sort" value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="recent">最近更新</option>
                <option value="label">按名称</option>
                <option value="provider">按服务商</option>
              </select>
            </div>
          </section>

          {visibleKeys.length > 0 ? (
            <>
              <p className="result-count">
                显示 <strong>{visibleKeys.length}</strong> / {state.keys.length} 把密钥
                {hasActiveFilter ? '（已应用筛选）' : ''}
              </p>
              <section className="key-grid" aria-label="密钥列表">
                {visibleKeys.map((item) => (
                  <KeyCard
                    key={item.id}
                    item={item}
                    provider={
                      providersById[item.providerId] || {
                        mark: '??',
                        color: '#6f7185',
                        name: item.providerId,
                        shortName: item.providerId,
                        hasBalance: false,
                        note: '未知服务商 · OpenAI 兼容 /chat/completions'
                      }
                    }
                    api={window.tokenDeck}
                    busy={busy}
                    onCheck={onCheck}
                    onQuota={onQuota}
                    onToggle={onToggle}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    showToast={showToast}
                  />
                ))}
              </section>
            </>
          ) : (
            <section className="panel">
              <EmptyState
                Icon={Search}
                title="没有符合条件的密钥"
                text="换一个搜索词，或把状态筛选切回“全部”。"
                action={
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => {
                      setQuery('');
                      setFilter('all');
                    }}
                  >
                    清除筛选
                  </button>
                }
              />
            </section>
          )}
        </>
      ) : (
        <section className="panel keys-empty-panel">
          <EmptyState
            Icon={KeyRound}
            title="从第一把 API Key 开始"
            text="给它起个容易辨认的名字，选好服务商，TokenDeck 会用 Windows DPAPI 加密后写进本机的 vault.json。"
            action={
              <button type="button" className="btn btn-primary" onClick={onAddKey}>
                <Plus size={17} /> 登记第一把密钥
              </button>
            }
          />
        </section>
      )}

      <aside className="vault-footnote">
        <ShieldCheck size={18} aria-hidden="true" />
        <p>
          保险库使用 Windows DPAPI 绑定当前账户，密文不能跨电脑或换账户恢复；换电脑或换账户后需要重新保存密钥。剪贴板里的明文可能被其它程序读取。
        </p>
      </aside>
    </div>
  );
}
