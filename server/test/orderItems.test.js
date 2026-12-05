// orderItems() must make a legacy single-service order and a cart order read
// identically, so no view needs a special case. The aggregation twin is
// exercised against real MongoDB when one is reachable (same discipline as
// test/orderStats.test.js), and skips cleanly when it isn't.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { orderItems, orderItemsLabel, orderTotalUnits, ORDER_ITEMS_EXPR } from '../lib/orderItems.js';
import { PAID_ACTIVE_MATCH, NET_AMOUNT_EXPR, NET_LINE_AMOUNT_EXPR } from '../lib/orderStats.js';

const legacyOrder = {
  _id: 'o1',
  service: 'svc-a',
  serviceSnapshot: { title: 'تصميم شعار', slug: 'logo', discordRoleId: 'role-a' },
  answers: [{ question: 'س', answer: 'ج' }],
  amount: 40,
  pricing: {
    basePrice: 50,
    serviceDiscountApplied: true,
    serviceDiscountPercent: 20,
    serviceDiscountAmount: 10,
    couponDiscountAmount: 0,
    finalPrice: 40,
  },
};

const cartOrder = {
  _id: 'o2',
  service: 'svc-a',
  serviceSnapshot: { title: 'تصميم شعار' },
  items: [
    {
      service: 'svc-a',
      serviceSnapshot: { title: 'تصميم شعار' },
      quantity: 2,
      answers: [],
      pricing: { lineBase: 20, lineTotal: 20 },
    },
    {
      service: 'svc-b',
      serviceSnapshot: { title: 'إعداد سيرفر' },
      quantity: 1,
      answers: [],
      pricing: { lineBase: 30, lineTotal: 30 },
    },
  ],
  amount: 50,
};

test('a legacy order reads as exactly one line', () => {
  const items = orderItems(legacyOrder);
  assert.equal(items.length, 1);
  assert.equal(items[0].service, 'svc-a');
  assert.equal(items[0].quantity, 1);
  assert.equal(items[0].serviceSnapshot.title, 'تصميم شعار');
  assert.deepEqual(items[0].answers, legacyOrder.answers);
});

test('the synthesized line carries the legacy pricing forward', () => {
  const [line] = orderItems(legacyOrder);
  assert.equal(line.pricing.lineBase, 50);
  assert.equal(line.pricing.lineTotal, 40);
  assert.equal(line.pricing.lineServiceDiscountAmount, 10);
  assert.equal(line.pricing.serviceDiscountApplied, true);
  assert.equal(line.pricing.serviceDiscountPercent, 20);
});

test('an ancient order with only `amount` still yields a usable line', () => {
  const [line] = orderItems({ service: 'x', amount: 15 });
  assert.equal(line.pricing.lineBase, 15);
  assert.equal(line.pricing.lineTotal, 15);
  assert.equal(line.quantity, 1);
});

test('a cart order returns its real lines untouched', () => {
  const items = orderItems(cartOrder);
  assert.equal(items.length, 2);
  assert.equal(items[1].serviceSnapshot.title, 'إعداد سيرفر');
});

test('an empty items array falls back to the legacy view, not to nothing', () => {
  const items = orderItems({ ...legacyOrder, items: [] });
  assert.equal(items.length, 1);
  assert.equal(items[0].service, 'svc-a');
});

test('a missing order yields no lines instead of throwing', () => {
  assert.deepEqual(orderItems(null), []);
  assert.deepEqual(orderItems(undefined), []);
});

test('totalUnits sums the quantities', () => {
  assert.equal(orderTotalUnits(legacyOrder), 1);
  assert.equal(orderTotalUnits(cartOrder), 3);
});

test('the label of a single-item order is just its service title', () => {
  assert.equal(orderItemsLabel(legacyOrder), 'تصميم شعار');
});

test('the label shows quantities and joins multiple services', () => {
  assert.equal(orderItemsLabel(cartOrder), 'تصميم شعار ×2 + إعداد سيرفر');
});

test('a long cart is truncated with a remainder count', () => {
  const many = {
    items: Array.from({ length: 5 }, (_, i) => ({
      serviceSnapshot: { title: `خدمة ${i + 1}` },
      quantity: 1,
    })),
  };
  assert.equal(orderItemsLabel(many), 'خدمة 1 + خدمة 2 +3 أخرى');
  assert.equal(orderItemsLabel(many, { max: 5 }), 'خدمة 1 + خدمة 2 + خدمة 3 + خدمة 4 + خدمة 5');
});

test('a line with no snapshot title degrades to a generic word', () => {
  assert.equal(orderItemsLabel({ items: [{ serviceSnapshot: {}, quantity: 2 }] }), 'خدمة ×2');
});

// --- The aggregation twin must agree with the JS helper ---

let connected = false;
try {
  // Own throwaway DB (not lightstore_test) so parallel test files never race
  await mongoose.connect(
    process.env.TEST_MONGO_URI_ITEMS || 'mongodb://127.0.0.1:27017/lightstore_test_items',
    { serverSelectionTimeoutMS: 2000 }
  );
  connected = true;
} catch {
  // MongoDB unavailable — the aggregation check self-skips
}
const skip = !connected && 'MongoDB not reachable — aggregation twin check skipped';

test('ORDER_ITEMS_EXPR agrees with orderItems() on both order shapes', { skip }, async () => {
  const user = new mongoose.Types.ObjectId();
  const svcA = new mongoose.Types.ObjectId();
  const svcB = new mongoose.Types.ObjectId();
  const stamp = Date.now();

  const policyAcceptance = {
    acceptedTerms: true,
    acceptedRefundPolicy: true,
    termsVersion: 1,
    refundVersion: 1,
    acceptedAt: new Date(),
  };

  const legacy = await Order.create({
    orderNumber: `ITM-${stamp}-1`,
    user,
    service: svcA,
    serviceSnapshot: { title: 'قديم' },
    amount: 40,
    pricing: { basePrice: 50, finalPrice: 40 },
    policyAcceptance,
  });
  const cart = await Order.create({
    orderNumber: `ITM-${stamp}-2`,
    user,
    service: svcA,
    serviceSnapshot: { title: 'أول' },
    items: [
      {
        service: svcA,
        serviceSnapshot: { title: 'أول' },
        quantity: 2,
        pricing: { lineBase: 20, lineTotal: 20 },
      },
      {
        service: svcB,
        serviceSnapshot: { title: 'ثاني' },
        quantity: 1,
        pricing: { lineBase: 30, lineTotal: 30 },
      },
    ],
    itemCount: 2,
    totalUnits: 3,
    amount: 50,
    policyAcceptance,
  });

  // The case that actually breaks naive $ifNull: the Order schema DEFAULTS
  // pricing.basePrice/finalPrice to 0, so this order has a present zero rather
  // than a missing field, and only `amount` carries the real number.
  const defaults = await Order.create({
    orderNumber: `ITM-${stamp}-3`,
    user,
    service: svcB,
    serviceSnapshot: { title: 'بلا تسعير مفصّل' },
    amount: 25,
    policyAcceptance,
  });

  const ids = [legacy._id, cart._id, defaults._id];
  const rows = await Order.aggregate([
    { $match: { _id: { $in: ids } } },
    { $project: { derived: ORDER_ITEMS_EXPR } },
  ]);
  const byId = new Map(rows.map((r) => [String(r._id), r.derived]));

  assert.equal(byId.get(String(defaults._id))[0].pricing.lineTotal, 25);

  for (const order of [legacy, cart, defaults]) {
    const fromJs = orderItems(order);
    const fromDb = byId.get(String(order._id));
    assert.equal(fromDb.length, fromJs.length, `line count for ${order.orderNumber}`);
    fromDb.forEach((line, i) => {
      assert.equal(String(line.service), String(fromJs[i].service));
      assert.equal(line.quantity, fromJs[i].quantity);
      assert.equal(line.pricing.lineBase, fromJs[i].pricing.lineBase);
      assert.equal(line.pricing.lineTotal, fromJs[i].pricing.lineTotal);
      assert.equal(line.serviceSnapshot.title, fromJs[i].serviceSnapshot.title);
    });
  }

  // An $unwind over the expression must attribute every cart line to its own
  // service — the reason the twin exists at all.
  const perService = await Order.aggregate([
    { $match: { _id: cart._id } },
    { $project: { derived: ORDER_ITEMS_EXPR } },
    { $unwind: '$derived' },
    { $group: { _id: '$derived.service', total: { $sum: '$derived.pricing.lineTotal' } } },
  ]);
  assert.equal(perService.length, 2);
  assert.equal(perService.reduce((t, r) => t + r.total, 0), 50);

  await Order.deleteMany({ _id: { $in: ids } });
});

test('per-line revenue credits secondary cart lines and prorates refunds', { skip }, async () => {
  const user = new mongoose.Types.ObjectId();
  const svcA = new mongoose.Types.ObjectId();
  const svcB = new mongoose.Types.ObjectId();
  const stamp = Date.now();
  const policyAcceptance = {
    acceptedTerms: true,
    acceptedRefundPolicy: true,
    termsVersion: 1,
    refundVersion: 1,
    acceptedAt: new Date(),
  };
  const paid = { status: 'paid', paymentStatus: 'paid', paidAt: new Date() };

  // A cart: 30 of service A + 70 of service B
  await Order.create({
    orderNumber: `REV-${stamp}-1`,
    user,
    service: svcA,
    serviceSnapshot: { title: 'A', category: 'تصميم' },
    items: [
      { service: svcA, serviceSnapshot: { title: 'A', category: 'تصميم' }, quantity: 1, pricing: { lineTotal: 30 } },
      { service: svcB, serviceSnapshot: { title: 'B', category: 'ديسكورد' }, quantity: 2, pricing: { lineTotal: 70 } },
    ],
    itemCount: 2,
    amount: 100,
    policyAcceptance,
    ...paid,
  });
  // A legacy order for A worth 20, half refunded
  await Order.create({
    orderNumber: `REV-${stamp}-2`,
    user,
    service: svcA,
    serviceSnapshot: { title: 'A', category: 'تصميم' },
    amount: 20,
    refundedAmount: 10,
    policyAcceptance,
    ...paid,
  });

  const rows = await Order.aggregate([
    { $match: { user, ...PAID_ACTIVE_MATCH } },
    { $project: { item: ORDER_ITEMS_EXPR, amount: 1, refundedAmount: 1 } },
    { $unwind: '$item' },
    {
      $group: {
        _id: '$item.service',
        orders: { $sum: 1 },
        netRevenue: { $sum: NET_LINE_AMOUNT_EXPR },
      },
    },
  ]);
  const by = new Map(rows.map((r) => [String(r._id), r]));

  // A: 30 from the cart + 10 net from the half-refunded legacy order
  assert.equal(by.get(String(svcA)).netRevenue, 40);
  assert.equal(by.get(String(svcA)).orders, 2);
  // B was the SECOND line of a cart — before the unwind it scored nothing
  assert.equal(by.get(String(svcB)).netRevenue, 70);
  assert.equal(by.get(String(svcB)).orders, 1);

  // Per-line revenue must still reconcile with the order-level total
  const [{ total }] = await Order.aggregate([
    { $match: { user, ...PAID_ACTIVE_MATCH } },
    { $group: { _id: null, total: { $sum: NET_AMOUNT_EXPR } } },
  ]);
  assert.equal(rows.reduce((t, r) => t + r.netRevenue, 0), total);

  await Order.deleteMany({ user });
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
