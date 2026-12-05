// Server error-code resolution through the errors catalogs.
//
// The catalogs are loaded via fs (not JSON imports — node:test friendly) into
// a fresh i18next instance, and the resolution below mirrors apiErrorMessage
// in src/api/axios.js: known code → catalog (params interpolated), unknown
// code → the server's Arabic message, nothing at all → the generic fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';

const load = (locale) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../src/locales/${locale}/errors.json`, import.meta.url)), 'utf8')
  );

const ar = load('ar');
const en = load('en');

const i18n = i18next.createInstance();
await i18n.init({
  lng: 'ar',
  fallbackLng: 'ar',
  resources: { ar: { errors: ar }, en: { errors: en } },
  interpolation: { escapeValue: false },
});

// The apiErrorMessage contract, minus the axios plumbing (which imports the
// app i18n singleton and can't load under node:test).
function resolve(data, fallback) {
  const code = data?.code;
  if (code && i18n.exists(`errors:${code}`)) return i18n.t(`errors:${code}`, data.params || {});
  return data?.message || fallback;
}

// Every code the server can emit today (routes/orders.js, server.js
// handlers, and the customer-facing libs) — parity-checked against BOTH
// catalogs so a new server code can't silently miss a translation.
const SERVER_CODES = [
  'auth_required', 'session_expired',
  'cart_empty', 'cart_too_many_lines', 'invalid_service_id', 'cart_duplicate_service',
  'quantity_invalid', 'cart_total_units_exceeded', 'quantity_not_allowed',
  'quantity_out_of_range', 'cart_total_too_high',
  'coupon_invalid', 'coupon_inactive', 'coupon_not_started', 'coupon_expired',
  'coupon_exhausted', 'coupon_user_limit', 'coupon_not_for_service',
  'coupon_not_for_cart', 'coupon_min_order', 'coupon_requires_payable',
  'pending_orders', 'open_quotes', 'open_tickets', 'daily_orders', 'order_cooldown',
  'out_of_stock', 'insufficient_stock', 'stock_reservation_failed',
  'terms_not_accepted', 'service_not_found', 'service_unavailable',
  'cart_service_unavailable', 'cart_line_not_payable',
  'answer_required', 'cart_answer_required', 'answer_invalid_option', 'cart_answer_invalid_option',
  'order_temporarily_unavailable',
  'invalid_order_id', 'order_not_found', 'stripe_disabled',
  'order_not_online_payable', 'retry_state_invalid', 'no_price_yet',
  'not_found', 'invalid_payload', 'server_error',
];

test('every server error code exists in BOTH catalogs, non-empty', () => {
  for (const code of SERVER_CODES) {
    assert.equal(typeof ar[code], 'string', `ar missing ${code}`);
    assert.ok(ar[code].trim(), `ar empty ${code}`);
    assert.equal(typeof en[code], 'string', `en missing ${code}`);
    assert.ok(en[code].trim(), `en empty ${code}`);
  }
});

test('the two catalogs carry exactly the same key set (no orphans either way)', () => {
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
});

test('Arabic resolution: a known code renders the Arabic catalog text with params', async () => {
  await i18n.changeLanguage('ar');
  assert.equal(
    resolve({ code: 'order_not_found', message: 'ignored' }),
    'الطلب غير موجود'
  );
  assert.equal(
    resolve({ code: 'order_cooldown', message: 'x', params: { seconds: 45 } }),
    'أرسلت طلباً قبل قليل — انتظر 45 ثانية قبل إرسال طلب جديد'
  );
  assert.equal(
    resolve({ code: 'insufficient_stock', message: 'x', params: { title: 'تصميم', remaining: 3 } }),
    'المتبقي من خدمة «تصميم» 3 فقط — قلّل الكمية'
  );
});

test('English resolution: the SAME code renders English — never the Arabic server message', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    resolve({ code: 'order_not_found', message: 'الطلب غير موجود' }),
    'Order not found'
  );
  assert.equal(
    resolve({ code: 'cart_answer_required', message: 'عربي', params: { label: 'Server name', serviceTitle: 'Logo design' } }),
    'The field "Server name" is required — service “Logo design”'
  );
  // Every server code must resolve to something with NO Arabic characters
  for (const code of SERVER_CODES) {
    const text = i18n.t(`errors:${code}`, { title: 'X', label: 'X', serviceTitle: 'X', min: 1, max: 9, count: 2, limit: 3, seconds: 5, remaining: 1 });
    assert.equal(/[؀-ۿ]/.test(text), false, `${code} renders Arabic in en: ${text}`);
  }
});

test('unknown-code fallback: the server message survives, then the caller fallback', async () => {
  await i18n.changeLanguage('en');
  assert.equal(
    resolve({ code: 'some_future_code', message: 'رسالة من الخادم' }),
    'رسالة من الخادم'
  );
  assert.equal(resolve({ code: 'some_future_code' }, 'generic fallback'), 'generic fallback');
  assert.equal(resolve(null, 'generic fallback'), 'generic fallback');
});
