// Integration tests for coupon reservation counting + idempotent usage
// recording. Runs against a THROWAWAY local database (lightstore_test) and
// skips cleanly when MongoDB is not reachable (e.g. CI without a DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';
import { checkCouponForOrder, recordCouponUsage } from '../lib/coupons.js';

const TEST_URI = process.env.TEST_MONGO_URI || 'mongodb://127.0.0.1:27017/lightstore_test';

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
const userB = new mongoose.Types.ObjectId();
const serviceId = new mongoose.Types.ObjectId();
// checkCouponForOrder only reads _id/priceAmount from the service
const fakeService = { _id: serviceId, priceAmount: 100 };

let seq = 0;
const makeOrder = (overrides = {}) =>
  Order.create({
    orderNumber: `TST-${Date.now()}-${(seq += 1)}`,
    user: userA,
    service: serviceId,
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 90,
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...overrides,
  });

test('valid coupon passes the full DB check', { skip }, async () => {
  await Coupon.create({ code: 'OK10', type: 'percent', value: 10 });
  const res = await checkCouponForOrder({ code: 'ok10', service: fakeService, userId: userA });
  assert.equal(res.ok, true);
  assert.equal(res.coupon.code, 'OK10'); // lookup is case-insensitive by normalization
});

test('unknown code rejected with Arabic message', { skip }, async () => {
  const res = await checkCouponForOrder({ code: 'NOPE', service: fakeService, userId: userA });
  assert.equal(res.ok, false);
  assert.match(res.message, /غير صحيح/);
});

test('pending orders RESERVE global uses — over-redemption blocked before payment', { skip }, async () => {
  const c = await Coupon.create({ code: 'ONCE', type: 'amount', value: 5, maxUses: 1 });
  // First customer applies it and has an unpaid checkout session open
  await makeOrder({
    coupon: { couponId: c._id, code: c.code, type: c.type, value: c.value, discountAmount: 5 },
  });
  const res = await checkCouponForOrder({ code: 'ONCE', service: fakeService, userId: userB });
  assert.equal(res.ok, false);
  assert.match(res.message, /استنفاد/);
});

test('cancelled orders free their reservation', { skip }, async () => {
  const c = await Coupon.create({ code: 'FREED', type: 'amount', value: 5, maxUses: 1 });
  await makeOrder({
    paymentStatus: 'cancelled',
    status: 'cancelled',
    coupon: { couponId: c._id, code: c.code, type: c.type, value: c.value, discountAmount: 5 },
  });
  const res = await checkCouponForOrder({ code: 'FREED', service: fakeService, userId: userB });
  assert.equal(res.ok, true);
});

test('per-user limit blocks the same user but not others', { skip }, async () => {
  const c = await Coupon.create({ code: 'PERUSER', type: 'percent', value: 10, maxUsesPerUser: 1 });
  await makeOrder({
    user: userA,
    paymentStatus: 'paid',
    status: 'paid',
    coupon: { couponId: c._id, code: c.code, type: c.type, value: c.value, discountAmount: 10 },
  });
  const again = await checkCouponForOrder({ code: 'PERUSER', service: fakeService, userId: userA });
  assert.equal(again.ok, false);
  assert.match(again.message, /الحد الأقصى/);
  const other = await checkCouponForOrder({ code: 'PERUSER', service: fakeService, userId: userB });
  assert.equal(other.ok, true);
});

test('recordCouponUsage counts exactly once under concurrent webhook replays', { skip }, async () => {
  const c = await Coupon.create({ code: 'IDEMP', type: 'percent', value: 10 });
  const order = await makeOrder({
    paymentStatus: 'paid',
    status: 'paid',
    coupon: { couponId: c._id, code: c.code, type: c.type, value: c.value, discountAmount: 10 },
  });

  // 5 concurrent deliveries of the same event + 2 late sequential replays
  const results = await Promise.all(Array.from({ length: 5 }, () => recordCouponUsage(order)));
  results.push(await recordCouponUsage(order));
  results.push(await recordCouponUsage(await Order.findById(order._id)));

  assert.equal(results.filter(Boolean).length, 1, 'exactly one call may win');
  const fresh = await Coupon.findById(c._id);
  assert.equal(fresh.usedCount, 1, 'usedCount incremented exactly once');
});

test('recordCouponUsage is a safe no-op for orders without a coupon', { skip }, async () => {
  const order = await makeOrder({ paymentStatus: 'paid', status: 'paid' });
  assert.equal(await recordCouponUsage(order), false);
});

test.after(async () => {
  if (connected) {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
