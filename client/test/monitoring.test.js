// Pure display logic for the Monitoring Center, plus the translation-catalog
// guarantee for the new customer-facing error codes.
//
// Follows the house test style: node --test, no DOM, catalogs read with
// readFileSync (JSON import assertions are not node:test friendly).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  statusTone,
  statusBadgeClass,
  badgeClass,
  severityMeta,
  eventTypeLabel,
  userStatusMeta,
  sessionStatusMeta,
  formatBytes,
  formatDuration,
  formatUptime,
  bucketShortLabel,
  formatDateTime,
  cleanParams,
  SEVERITY_META,
  EVENT_TYPE_LABELS,
} from '../src/lib/monitoring.js';

// ---------- status tones (the colour-coded badges) ----------

test('statusTone maps every HTTP class to the documented tone', () => {
  assert.equal(statusTone(200), 'ok');
  assert.equal(statusTone(201), 'ok');
  assert.equal(statusTone(204), 'ok');
  assert.equal(statusTone(301), 'muted');
  assert.equal(statusTone(304), 'muted');
  assert.equal(statusTone(400), 'warn');
  assert.equal(statusTone(404), 'warn');
  assert.equal(statusTone(429), 'warn');
  assert.equal(statusTone(500), 'danger');
  assert.equal(statusTone(502), 'danger');
});

test('statusTone degrades safely on missing or nonsense values', () => {
  assert.equal(statusTone(0), 'muted');
  assert.equal(statusTone(null), 'muted');
  assert.equal(statusTone(undefined), 'muted');
  assert.equal(statusTone('nope'), 'muted');
});

test('statusBadgeClass only ever produces classes that exist in index.css', () => {
  const allowed = new Set([
    'badge badge-ok',
    'badge badge-warn',
    'badge badge-danger',
    'badge badge-muted',
    'badge badge-gold',
  ]);
  for (const code of [200, 301, 404, 500, 0, null]) {
    assert.ok(allowed.has(statusBadgeClass(code)), `unknown class for ${code}`);
  }
  assert.ok(allowed.has(badgeClass('nonexistent-tone')), 'unknown tones must fall back');
});

// ---------- severity ----------

test('severity ranking is strictly ordered info → critical', () => {
  const order = ['info', 'low', 'medium', 'high', 'critical'];
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(
      SEVERITY_META[order[i]].rank > SEVERITY_META[order[i - 1]].rank,
      `${order[i]} must outrank ${order[i - 1]}`
    );
  }
});

test('every severity has an Arabic label and a valid tone', () => {
  for (const [key, meta] of Object.entries(SEVERITY_META)) {
    assert.ok(meta.label, `${key} has no label`);
    assert.match(meta.label, /[؀-ۿ]/, `${key} label must be Arabic`);
    assert.ok(['ok', 'warn', 'danger', 'muted', 'gold'].includes(meta.tone));
  }
});

test('severityMeta falls back to info for an unknown severity', () => {
  assert.equal(severityMeta('made-up').label, SEVERITY_META.info.label);
  assert.equal(severityMeta(undefined).label, SEVERITY_META.info.label);
});

// ---------- event types ----------

test('every server security-event type has an Arabic label', () => {
  // Mirrors SECURITY_EVENT_TYPES in server/models/SecurityEvent.js. If the
  // server grows a type, this list is where the UI notices.
  const serverTypes = [
    'failed_admin_login', 'oauth_login_failed', 'suspended_user_attempt',
    'blocked_user_attempt', 'session_revoked_use', 'rate_limited',
    'unauthorized_admin_access', 'invalid_token', 'sensitive_path_probe',
    'repeated_404_scan', 'stripe_signature_invalid', 'server_error',
    'account_status_changed', 'role_changed', 'sessions_revoked',
  ];
  for (const type of serverTypes) {
    assert.ok(EVENT_TYPE_LABELS[type], `missing Arabic label for ${type}`);
    assert.match(EVENT_TYPE_LABELS[type], /[؀-ۿ]/, `${type} label must be Arabic`);
  }
});

test('eventTypeLabel shows the raw key for an unknown type rather than nothing', () => {
  assert.equal(eventTypeLabel('brand_new_type'), 'brand_new_type');
  assert.equal(eventTypeLabel(''), '');
});

// ---------- status metadata ----------

test('user and session statuses carry Arabic labels and sensible tones', () => {
  assert.equal(userStatusMeta('active').tone, 'ok');
  assert.equal(userStatusMeta('suspended').tone, 'warn');
  assert.equal(userStatusMeta('blocked').tone, 'danger');
  // Unknown/absent status must read as active, matching the server's
  // treatment of legacy documents without the field
  assert.equal(userStatusMeta(undefined).tone, 'ok');

  assert.equal(sessionStatusMeta('active').tone, 'ok');
  assert.equal(sessionStatusMeta('revoked').tone, 'danger');
  assert.equal(sessionStatusMeta('expired').tone, 'muted');

  for (const meta of [userStatusMeta('suspended'), sessionStatusMeta('revoked')]) {
    assert.match(meta.label, /[؀-ۿ]/);
  }
});

// ---------- formatters ----------

test('formatBytes scales through the units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1048576), '1 MB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5 MB');
  assert.ok(formatBytes(3 * 1024 ** 3).endsWith('GB'));
});

test('formatBytes handles missing and negative values', () => {
  assert.equal(formatBytes(null), '0 B');
  assert.equal(formatBytes(undefined), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes('abc'), '0 B');
});

test('formatDuration switches from milliseconds to seconds', () => {
  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(87), '87ms');
  assert.equal(formatDuration(999), '999ms');
  assert.equal(formatDuration(1000), '1s');
  assert.equal(formatDuration(1870), '1.9s');
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(-1), '—');
});

test('formatUptime reports days, hours and minutes', () => {
  assert.equal(formatUptime(0), '0د');
  assert.equal(formatUptime(90), '1د');
  assert.equal(formatUptime(3600 * 4 + 60 * 12), '4س 12د');
  assert.equal(formatUptime(86400 * 3 + 3600 * 4), '3ي 4س');
  assert.equal(formatUptime(null), '0د');
});

test('bucketShortLabel parses keys as strings, never through new Date()', () => {
  // Re-parsing '2026-07-29' as UTC and formatting it locally shifts the label
  // by a day west of Greenwich — the reason this is string arithmetic.
  assert.equal(bucketShortLabel('2026-07-29 14:00'), '14:00');
  assert.equal(bucketShortLabel('2026-07-29'), '29/7');
  assert.equal(bucketShortLabel('2026-01-05'), '5/1');
  assert.equal(bucketShortLabel(''), '');
  assert.equal(bucketShortLabel(null), '');
});

test('formatDateTime degrades to a dash instead of "Invalid Date"', () => {
  assert.equal(formatDateTime(null), '—');
  assert.equal(formatDateTime(undefined), '—');
  assert.equal(formatDateTime(''), '—');
  assert.equal(formatDateTime('not a date'), '—');
  assert.notEqual(formatDateTime('2026-07-29T12:00:00Z'), '—');
});

// ---------- query params ----------

test('cleanParams drops empty values so URLs stay readable', () => {
  assert.deepEqual(
    cleanParams({ q: 'sara', role: '', status: null, page: 2, verified: undefined, flag: false }),
    { q: 'sara', page: 2 }
  );
  assert.deepEqual(cleanParams({}), {});
  assert.deepEqual(cleanParams(null), {});
});

test('cleanParams keeps legitimate falsy-looking values', () => {
  // 0 and '0' are real filter values, not absences
  assert.deepEqual(cleanParams({ minMs: 0, page: '0' }), { minMs: 0, page: '0' });
});

// ---------- translation catalogs ----------

const catalog = (locale) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/errors.json`, import.meta.url)), 'utf8')
  );

test('the new server error codes exist in BOTH locale catalogs', () => {
  // These are returned by middleware/auth.js and reach real customers when an
  // account is moderated — an untranslated code would render as raw English.
  const codes = ['account_suspended', 'account_blocked', 'super_admin_required'];
  const ar = catalog('ar');
  const en = catalog('en');
  for (const code of codes) {
    assert.ok(ar[code], `missing Arabic translation for ${code}`);
    assert.ok(en[code], `missing English translation for ${code}`);
    assert.ok(ar[code].trim().length > 0, `empty Arabic translation for ${code}`);
    assert.ok(en[code].trim().length > 0, `empty English translation for ${code}`);
  }
});

test('the new Arabic strings are Arabic and the English ones are not', () => {
  const ar = catalog('ar');
  const en = catalog('en');
  for (const code of ['account_suspended', 'account_blocked', 'super_admin_required']) {
    assert.match(ar[code], /[؀-ۿ]/, `${code} (ar) should contain Arabic`);
    assert.ok(!/[؀-ۿ]/.test(en[code]), `${code} (en) should not contain Arabic`);
  }
});

test('both catalogs still declare exactly the same set of keys', () => {
  const arKeys = Object.keys(catalog('ar')).sort();
  const enKeys = Object.keys(catalog('en')).sort();
  assert.deepEqual(arKeys, enKeys, 'the two error catalogs have drifted apart');
});
