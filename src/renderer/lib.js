export const CHECK_LABELS = {
  ok: '可用',
  invalid_key: '密钥无效',
  payment_required: '余额不足',
  rate_limited: '限流或额度用尽',
  model_unavailable: '模型或接口不可用',
  bad_request: '请求参数被拒绝',
  server: '上游服务异常',
  network: '网络或服务不可达',
  not_configured: '缺少测活条件',
  error: '未确认成功'
};

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

export function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return number.toLocaleString('zh-CN');
}

const compactNumber = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 1
});

export function formatCompactNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  if (number < 10000) return formatNumber(number);
  return compactNumber.format(number);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatShortTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDuration(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return '—';
  if (number < 1000) return `${Math.round(number)} ms`;
  return `${(number / 1000).toFixed(number < 10000 ? 2 : 1)} s`;
}

export function localDayKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function getCheckState(check) {
  if (!check) return { tone: 'idle', label: '未测试' };
  if (check.ok) return { tone: 'ok', label: '可用' };
  return { tone: 'bad', label: CHECK_LABELS[check.status] || '测活未通过' };
}

export function getKeyStatus(item) {
  if (!item.enabled) return { tone: 'muted', label: '已停用' };
  return getCheckState(item.lastCheck);
}

export function unwrapResult(result, fallback = '操作失败，请稍后再试。') {
  if (!result || result.ok !== true) {
    throw new Error((result && result.error) || fallback);
  }
  return result;
}

export function sameDay(date, reference = new Date()) {
  return localDayKey(date) === localDayKey(reference);
}
