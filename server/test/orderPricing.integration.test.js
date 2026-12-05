// Integration tests for admin manual order pricing (applyManualPricing) and
// the price-lock guarantees around it. Runs against a THROWAWAY local
// database (lightstore_test) and skips cleanly when MongoDB is not reachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Service from '../models/Service.js';
import Coupon from '../models/Coupon.js';
import { applyManualPricing } from '../lib/orderPricing.js';

// Separate throwaway DB from coupons.integration.test.js — node --test runs
// files in parallel processes and that file drops ITS database at startup.
const TEST_URI =
  process.env.TEST_MONGO_URI_PRICING || 'mongodb://127.0.0.1:27017/lightstore_test_pricing';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}

const skip = !connected && 'MongoDB not reachable — integration tests skipped';

const userA = new mongoose.Types.ObjectId();
const adminId = new mongoose.Types.ObjectId();

let seq = 0;
const makeOrder = (overrides = {}) =>
  Order.create({
    orderNumber: `PRC-${Date.now()}-${(seq += 1)}`,
    user: userA,
    service: new mongoose.Types.ObjectId(),
    status: 'quote_requested',
    paymentProvider: 'none',
    paymentStatus: 'not_required',
    amount: 0,
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...overrides,
  });

test('admin prices a quote order → payable snapshot + audit trail + version bump', { skip }, async () => {
  const order = await makeOrder();
  assert.equal(order.amount, 0);
  assert.equal(order.pricingVersion, 1);

  const verdict = applyManualPricing(order, {
    baseAmount: 60,
    discountType: 'amount',
    discountValue: 10,
    note: 'سعر متفق عليه في التذكرة',
    currency: 'usd',
    setByAdmin: adminId,
    setByName: 'TestAdmin',
  });
  assert.equal(verdict.ok, true);
  await order.save({ validateModifiedOnly: true });

  const saved = await Order.findById(order._id);
  assert.equal(saved.amount, 50);
  assert.equal(saved.pricing.basePrice, 60);
  assert.equal(saved.pricing.manualDiscountAmount, 10);
  assert.equal(saved.pricing.finalPrice, 50);
  assert.equal(saved.currency, 'usd');
  assert.equal(saved.status, 'pending_payment');
  assert.equal(saved.paymentStatus, 'pending');
  assert.equal(saved.paymentProvider, 'stripe');
  assert.equal(saved.pricingVersion, 2);
  assert.equal(saved.priceNote, 'سعر متفق عليه في التذكرة');
  assert.equal(saved.priceHistory.length, 1);
  assert.equal(saved.priceHistory[0].setByName, 'TestAdmin');
  assert.equal(String(saved.priceHistory[0].setByAdmin), String(adminId));
  assert.equal(saved.priceHistory[0].previousAmount, 0);
  assert.equal(saved.priceHistory[0].newAmount, 50);
});

test('legacy amount=0 order (old data, no snapshot) can be priced', { skip }, async () => {
  // Simulates an order created before the pricing snapshot existed
  const order = await makeOrder({ status: 'pending_payment', paymentProvider: 'stripe', paymentStatus: 'pending' });
  order.pricing = undefined;
  const verdict = applyManualPricing(order, { baseAmount: 25, currency: 'usd' });
  assert.equal(verdict.ok, true);
  await order.save({ validateModifiedOnly: true });
  const saved = await Order.findById(order._id);
  assert.equal(saved.amount, 25);
  assert.equal(saved.pricing.finalPrice, 25);
});

test('a PAID order can never be repriced', { skip }, async () => {
  const order = await makeOrder({
    status: 'paid',
    paymentProvider: 'stripe',
    paymentStatus: 'paid',
    amount: 40,
    paidAt: new Date(),
  });
  const verdict = applyManualPricing(order, { baseAmount: 99, currency: 'usd' });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /مدفوع/);
  const saved = await Order.findById(order._id);
  assert.equal(saved.amount, 40); // untouched
});

test('a refunded order can never be repriced', { skip }, async () => {
  const order = await makeOrder({
    status: 'refunded',
    paymentProvider: 'stripe',
    paymentStatus: 'refunded',
    amount: 40,
  });
  const verdict = applyManualPricing(order, { baseAmount: 99, currency: 'usd' });
  assert.equal(verdict.ok, false);
});

test('a cancelled order can never be repriced silently — status change first', { skip }, async () => {
  const byStatus = await makeOrder({ status: 'cancelled' });
  const v1 = applyManualPricing(byStatus, { baseAmount: 30, currency: 'usd' });
  assert.equal(v1.ok, false);
  assert.match(v1.message, /ملغي/);

  const byPayment = await makeOrder({
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'cancelled',
    amount: 20,
  });
  const v2 = applyManualPricing(byPayment, { baseAmount: 30, currency: 'usd' });
  assert.equal(v2.ok, false);
  assert.equal(byPayment.amount, 20); // untouched
});

test('repricing invalidates the old checkout session reference and bumps the version', { skip }, async () => {
  const order = await makeOrder({
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 30,
    stripeSessionId: 'cs_test_old_session',
    pricing: {
      basePrice: 30,
      serviceDiscountApplied: false,
      serviceDiscountPercent: 0,
      serviceDiscountAmount: 0,
      couponDiscountAmount: 0,
      manualDiscountAmount: 0,
      finalPrice: 30,
    },
  });
  const verdict = applyManualPricing(order, { baseAmount: 45, currency: 'usd' });
  assert.equal(verdict.ok, true);
  await order.save({ validateModifiedOnly: true });
  const saved = await Order.findById(order._id);
  assert.equal(saved.stripeSessionId, ''); // old session detached
  assert.equal(saved.pricingVersion, 2); // webhook refuses version-1 sessions
  assert.equal(saved.amount, 45);
  assert.equal(saved.priceHistory[0].previousAmount, 30);
});

test('an unpaid coupon reservation is released on manual repricing; a paid one is kept', { skip }, async () => {
  const c = await Coupon.create({ code: `MP-${Date.now()}`, type: 'amount', value: 5 });
  const unpaid = await makeOrder({
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 20,
    coupon: { couponId: c._id, code: c.code, type: c.type, value: 5, discountAmount: 5, usageCounted: false },
  });
  applyManualPricing(unpaid, { baseAmount: 35, currency: 'usd' });
  await unpaid.save({ validateModifiedOnly: true });
  const savedUnpaid = await Order.findById(unpaid._id);
  assert.equal(savedUnpaid.coupon.couponId, null); // reservation freed
  assert.equal(savedUnpaid.coupon.code, '');

  // usageCounted=true means the webhook already recorded a confirmed use —
  // applyManualPricing refuses paid orders anyway, but the guard is explicit
  const counted = await makeOrder({
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 20,
    coupon: { couponId: c._id, code: c.code, type: c.type, value: 5, discountAmount: 5, usageCounted: true },
  });
  applyManualPricing(counted, { baseAmount: 35, currency: 'usd' });
  assert.equal(counted.coupon.code, c.code); // paid-coupon snapshot preserved
});

test('changing the SERVICE price never changes an existing order snapshot', { skip }, async () => {
  const service = await Service.create({
    title: 'Snapshot Service',
    slug: `snapshot-svc-${Date.now()}`,
    shortDescription: 'x',
    category: new mongoose.Types.ObjectId(),
    priceType: 'fixed',
    priceAmount: 25,
    allowOnlinePayment: true,
  });
  const order = await makeOrder({
    service: service._id,
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 25,
    pricing: {
      basePrice: 25,
      serviceDiscountApplied: false,
      serviceDiscountPercent: 0,
      serviceDiscountAmount: 0,
      couponDiscountAmount: 0,
      manualDiscountAmount: 0,
      finalPrice: 25,
    },
  });

  await Service.updateOne({ _id: service._id }, { priceAmount: 99 });

  const saved = await Order.findById(order._id);
  assert.equal(saved.pricing.finalPrice, 25);
  assert.equal(saved.amount, 25);
  // The retry-payment route charges pricing.finalPrice (then order.amount) —
  // never the live service price — so the customer still pays 25.
});

test('manual pricing input garbage (NaN/negative/oversized) is rejected against the DB doc too', { skip }, async () => {
  const order = await makeOrder();
  for (const bad of [NaN, -10, 0, 'xyz', Infinity, 10000000]) {
    const verdict = applyManualPricing(order, { baseAmount: bad, currency: 'usd' });
    assert.equal(verdict.ok, false, `baseAmount=${bad} must be rejected`);
  }
  assert.equal(order.amount, 0); // untouched by failed attempts
});

test.after(async () => {
  if (connected) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
