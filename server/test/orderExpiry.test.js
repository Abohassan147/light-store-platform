// 24h auto-cancel decision logic (lib/orderExpiry.js) — pure helpers only,
// no DB/Discord/Stripe needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  paymentWindowStart,
  isPaymentExpired,
  PAYMENT_EXPIRY_MS,
} from '../lib/orderExpiry.js';

const HOUR = 60 * 60 * 1000;
const now = new Date('2026-07-30T12:00:00Z');
const hoursAgo = (h) => new Date(now.getTime() - h * HOUR);

test('window starts at pendingPaymentSince when present', () => {
  const order = {
    pendingPaymentSince: hoursAgo(2),
    createdAt: hoursAgo(100),
    priceHistory: [{ at: hoursAgo(50) }],
  };
  assert.equal(paymentWindowStart(order).getTime(), hoursAgo(2).getTime());
  assert.equal(isPaymentExpired(order, now), false);
});

test('legacy order falls back to the LAST price approval, then createdAt', () => {
  const priced = {
    pendingPaymentSince: null,
    createdAt: hoursAgo(100),
    priceHistory: [{ at: hoursAgo(30) }, { at: hoursAgo(5) }],
  };
  assert.equal(paymentWindowStart(priced).getTime(), hoursAgo(5).getTime());
  assert.equal(isPaymentExpired(priced, now), false);

  const neverPriced = { pendingPaymentSince: null, createdAt: hoursAgo(25), priceHistory: [] };
  assert.equal(paymentWindowStart(neverPriced).getTime(), hoursAgo(25).getTime());
  assert.equal(isPaymentExpired(neverPriced, now), true);
});

test('expiry boundary is exactly 24 hours', () => {
  assert.equal(PAYMENT_EXPIRY_MS, 24 * HOUR);
  assert.equal(isPaymentExpired({ pendingPaymentSince: hoursAgo(24) }, now), true);
  assert.equal(isPaymentExpired({ pendingPaymentSince: hoursAgo(23.9) }, now), false);
});

test('a quote order re-priced yesterday but created a week ago is NOT expired', () => {
  // The clock counts from when payment became POSSIBLE, never from creation
  const order = {
    pendingPaymentSince: hoursAgo(3),
    createdAt: hoursAgo(24 * 7),
    priceHistory: [{ at: hoursAgo(24 * 6) }],
  };
  assert.equal(isPaymentExpired(order, now), false);
});
