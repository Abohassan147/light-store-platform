/* Pure display logic for مركز المراقبة والتحكم (Monitoring Center).

   Kept out of the components so node --test can exercise it without a DOM
   (test/monitoring.test.js), and so every tab shares ONE definition of
   status-code classes, severity ranking and byte/duration formatting instead
   of five slightly different ones. */

// HTTP status → tone key shared with the .badge-* CSS vocabulary
export function statusTone(code) {
  const n = Number(code) || 0;
  if (n >= 500) return 'danger';
  if (n >= 400) return 'warn';
  if (n >= 300) return 'muted';
  if (n >= 200) return 'ok';
  return 'muted';
}

const BADGE_BY_TONE = {
  ok: 'badge badge-ok',
  warn: 'badge badge-warn',
  danger: 'badge badge-danger',
  muted: 'badge badge-muted',
  gold: 'badge badge-gold',
};

export const badgeClass = (tone) => BADGE_BY_TONE[tone] || BADGE_BY_TONE.muted;

export const statusBadgeClass = (code) => badgeClass(statusTone(code));

// Severity metadata, ordered least → most severe
export const SEVERITY_META = {
  info: { label: 'معلومة', tone: 'muted', rank: 0 },
  low: { label: 'منخفضة', tone: 'ok', rank: 1 },
  medium: { label: 'متوسطة', tone: 'warn', rank: 2 },
  high: { label: 'عالية', tone: 'danger', rank: 3 },
  critical: { label: 'حرجة', tone: 'danger', rank: 4 },
};

export const severityMeta = (severity) => SEVERITY_META[severity] || SEVERITY_META.info;

// Arabic labels for the server's SecurityEvent types (open set — unknown
// types fall back to the raw key so a new server type is never invisible)
export const EVENT_TYPE_LABELS = {
  failed_admin_login: 'فشل تسجيل دخول أدمن',
  oauth_login_failed: 'فشل تسجيل دخول OAuth',
  suspended_user_attempt: 'محاولة من حساب موقوف',
  blocked_user_attempt: 'نشاط من حساب محظور',
  session_revoked_use: 'استخدام جلسة منتهية',
  rate_limited: 'تجاوز حد المحاولات',
  unauthorized_admin_access: 'وصول إداري غير مصرح',
  invalid_token: 'توكن غير صالح',
  sensitive_path_probe: 'فحص مسارات حساسة',
  repeated_404_scan: 'فحص 404 متكرر',
  stripe_signature_invalid: 'توقيع Stripe غير صالح',
  server_error: 'خطأ خادم غير متوقع',
  account_status_changed: 'تغيير حالة حساب',
  role_changed: 'تغيير رتبة',
  sessions_revoked: 'إنهاء جلسات',
};

export const eventTypeLabel = (type) => EVENT_TYPE_LABELS[type] || String(type || '');

export const USER_STATUS_META = {
  active: { label: 'نشط', tone: 'ok' },
  suspended: { label: 'موقوف مؤقتاً', tone: 'warn' },
  blocked: { label: 'محظور', tone: 'danger' },
};

export const userStatusMeta = (status) => USER_STATUS_META[status] || USER_STATUS_META.active;

export const SESSION_STATUS_META = {
  active: { label: 'نشطة', tone: 'ok' },
  expired: { label: 'منتهية', tone: 'muted' },
  revoked: { label: 'مُنهاة', tone: 'danger' },
};

export const sessionStatusMeta = (status) =>
  SESSION_STATUS_META[status] || SESSION_STATUS_META.expired;

// 1536 → "1.5 KB". Logs and memory panels only — not money.
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const power = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const value = n / 1024 ** power;
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[power]}`;
}

// 87 → "87ms", 1870 → "1.9s". A missing value is "—", never "0ms": Number(null)
// is 0, and rendering an unrecorded duration as an instant response is a lie.
export function formatDuration(ms) {
  if (ms === null || ms === undefined || ms === '') return '—';
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return `${Math.round(n)}ms`;
  return `${Math.round(n / 100) / 10}s`;
}

// Uptime seconds → "3ي 4س" / "4س 12د" / "12د"
export function formatUptime(seconds) {
  const n = Math.max(0, Math.trunc(Number(seconds) || 0));
  const days = Math.floor(n / 86400);
  const hours = Math.floor((n % 86400) / 3600);
  const minutes = Math.floor((n % 3600) / 60);
  if (days > 0) return `${days}ي ${hours}س`;
  if (hours > 0) return `${hours}س ${minutes}د`;
  return `${minutes}د`;
}

// Server bucket keys: '2026-07-29 14:00' (hourly) or '2026-07-29' (daily).
// Parsed as strings — never through new Date() (timezone shift, see
// pages/admin/dashboard/format.js for the original rationale).
export function bucketShortLabel(key) {
  const raw = String(key || '');
  if (raw.includes(' ')) return raw.split(' ')[1] || raw;
  const parts = raw.split('-');
  if (parts.length === 3) return `${Number(parts[2])}/${Number(parts[1])}`;
  return raw;
}

// Shared timestamp rendering (house style: ar-EG date + short time)
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString('ar-EG')} ${d.toLocaleTimeString('ar', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

// Query-param object → object with empty values dropped, ready for axios
// `params`. Keeps URLs and cache keys clean of `&status=&role=` noise.
export function cleanParams(params) {
  return Object.fromEntries(
    Object.entries(params || {}).filter(
      ([, value]) => value !== '' && value !== null && value !== undefined && value !== false
    )
  );
}
