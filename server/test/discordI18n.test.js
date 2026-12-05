// The Discord customer-message localization mechanism (lib/discordI18n.js):
// locale resolution, Arabic fallback for every non-'en' value, interpolation,
// and a sweep proving the English table never leaks Arabic characters.
//
// lib/orderRoles.js deliberately has NO entries here: everything it emits
// goes to the staff roles-log channel (DISCORD_ROLES_LOG_CHANNEL_ID) or the
// admin settings form — internal material that stays Arabic by policy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dt, resolveLocale, statusLabel, payLabel } from '../lib/discordI18n.js';

const ARABIC = /[؀-ۿ]/;

// Every key the customer-facing senders (lib/orderTickets.js, lib/chat.js
// paid notice) use today — the sweep below walks BOTH languages through all
// of them.
const TICKET_KEYS = [
  'ticket.title', 'ticket.orderNumber', 'ticket.service', 'ticket.services',
  'ticket.serviceFallback', 'ticket.serviceCount', 'ticket.totalUnits',
  'ticket.orderStatus', 'ticket.paymentStatus', 'ticket.customerNote',
  'ticket.orderDetails', 'ticket.itemDetails', 'ticket.adminPanel',
  'ticket.truncated', 'ticket.welcome', 'ticket.closeButton', 'ticket.andMore',
  'ticket.topicSingle', 'ticket.topicCart', 'payment.confirmed',
];
const STATUSES = [
  'quote_requested', 'pending_payment', 'paid', 'in_progress', 'delivered',
  'completed', 'cancelled', 'refunded', 'payment_failed',
];
const PAY_STATUSES = ['not_required', 'pending', 'paid', 'failed', 'cancelled', 'refunded'];
const PARAMS = {
  orderNumber: 'LS-1042', title: 'Logo design', url: 'https://x/admin',
  memberId: '123', label: 'Cart', count: 3,
};

test('Arabic message: the default locale renders the exact Arabic template', () => {
  assert.equal(
    dt('ar', 'payment.confirmed', { orderNumber: 'LS-7' }),
    '✅ تم تأكيد الدفع للطلب **LS-7** عبر Stripe — سيبدأ فريقنا العمل على طلبك.'
  );
  assert.equal(dt('ar', 'ticket.orderNumber'), 'رقم الطلب');
});

test('English message: locale "en" renders English with values interpolated', () => {
  assert.equal(
    dt('en', 'payment.confirmed', { orderNumber: 'LS-7' }),
    '✅ Payment confirmed for order **LS-7** via Stripe — our team will start working on your order.'
  );
  assert.equal(dt('en', 'ticket.title', { orderNumber: 'LS-9' }), '🎫 Order ticket LS-9');
});

test('missing / empty / unsupported locale all fall back to Arabic', () => {
  for (const locale of [undefined, null, '', 'fr', 'EN', 'en-US', 42]) {
    assert.equal(resolveLocale(locale), 'ar', `resolveLocale(${JSON.stringify(locale)})`);
    assert.equal(
      dt(locale, 'ticket.orderNumber'),
      'رقم الطلب',
      `dt(${JSON.stringify(locale)}) should render Arabic`
    );
  }
  assert.equal(resolveLocale('en'), 'en');
});

test('interpolation: every {name} placeholder substitutes; undefined params stay visible', () => {
  assert.equal(
    dt('en', 'ticket.topicCart', { orderNumber: 'LS-1', label: 'Design pack', count: 4 }),
    'Order LS-1 — Design pack (4 services)'
  );
  // An undefined param leaves its placeholder intact (reviewable, not blank)
  assert.equal(dt('en', 'ticket.itemDetails', {}), 'Details: {title}');
});

test('the ENTIRE English surface renders with zero Arabic characters', () => {
  const rendered = [
    ...TICKET_KEYS.map((k) => dt('en', k, PARAMS)),
    ...STATUSES.map((s) => statusLabel('en', s)),
    ...PAY_STATUSES.map((p) => payLabel('en', p)),
  ];
  for (const text of rendered) {
    assert.ok(text.length > 0, 'no empty templates');
    assert.equal(ARABIC.test(text), false, `Arabic leaked into en output: ${text}`);
  }
});

test('a status the table does not know falls back to the raw enum in both locales', () => {
  assert.equal(statusLabel('en', 'weird_status'), 'weird_status');
  assert.equal(statusLabel(undefined, 'weird_status'), 'weird_status');
  assert.equal(payLabel('en', 'weird_pay'), 'weird_pay');
});

test('a typo key degrades to an empty string instead of crashing a Discord send', () => {
  assert.equal(dt('en', 'ticket.doesNotExist'), '');
  assert.equal(dt('ar', 'nope.nothing'), '');
});
