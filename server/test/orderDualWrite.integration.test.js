// The dual-write contract: every new order carries items[], AND every legacy
// top-level field keeps the exact meaning it had before the cart existed.
// This is what lets admin views, analytics, tickets and the role paths stay
// untouched while items[] rolls out.
//
// Builds the payload the same way routes/orders.js does (computeCartPricing →
// items[] → legacy mirror) and persists it, so a schema or rounding mistake
// shows up here rather than in production.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { computeCartPricing, round2 } from '../lib/pricing.js';
import { orderItems, orderItemsLabel } from '../lib/orderItems.js';
import { netPaidAmount, NET_AMOUNT_EXPR, PAID_ACTIVE_MATCH } from '../lib/orderStats.js';

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI =
  process.env.TEST_MONGO_URI_DUALWRITE || 'mongodb://127.0.0.1:27017/lightstore_test_dualwrite';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

let seq = 0;
const svc = (over = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  title: `خدمة ${(seq += 1)}`,
  slug: `svc-${seq}`,
  price: '$10',
  priceAmount: 10,
  priceType: 'fixed',
  allowOnlinePayment: true,
  discordRoleId: '',
  ...over,
});

// Mirrors the payload construction in routes/orders.js
function buildOrderPayload(cartLines, coupon = null) {
  const pricing = computeCartPricing({ items: cartLines, coupon });
  assert.equal(pricing.ok, true);

  const items = cartLines.map((line, i) => ({
    service: line.service._id,
    serviceSnapshot: {
      title: line.service.title,
      slug: line.service.slug,
      category: '',
      price: line.service.price,
      priceType: line.service.priceType,
      currency: 'usd',
      discordRoleId: line.service.discordRoleId || '',
    },
    quantity: line.quantity,
    answers: line.answers || [],
    pricing: pricing.items[i],
  }));

  return {
    payload: {
      orderNumber: `DW-${Date.now()}-${(seq += 1)}`,
      user: new mongoose.Types.ObjectId(),
      items,
      itemCount: items.length,
      totalUnits: items.reduce((t, i) => t + i.quantity, 0),
      service: items[0].service,
      serviceSnapshot: items[0].serviceSnapshot,
      answers: items[0].answers,
      status: 'pending_payment',
      paymentProvider: 'stripe',
      paymentStatus: 'pending',
      amount: pricing.finalPrice,
      pricing: {
        basePrice: pricing.basePrice,
        serviceDiscountApplied: pricing.serviceDiscountApplied,
        serviceDiscountPercent: pricing.serviceDiscountPercent,
        serviceDiscountAmount: pricing.serviceDiscountAmount,
        couponDiscountAmount: pricing.couponDiscountAmount,
        finalPrice: pricing.finalPrice,
      },
      currency: 'usd',
      policyAcceptance: {
        acceptedTerms: true,
        acceptedRefundPolicy: true,
        termsVersion: 1,
        refundVersion: 1,
        acceptedAt: new Date(),
      },
    },
    pricing,
  };
}

test('a multi-line cart persists items[] with per-line pricing intact', { skip }, async () => {
  const a = svc({ priceAmount: 9.99, title: 'تصميم شعار' });
  const b = svc({ priceAmount: 25, title: 'إعداد سيرفر' });
  const { payload } = buildOrderPayload([
    { service: a, quantity: 3, answers: [{ question: 'س', answer: 'ج' }] },
    { service: b, quantity: 1, answers: [] },
  ]);

  const order = await Order.create(payload);
  const saved = await Order.findById(order._id).lean();

  assert.equal(saved.items.length, 2);
  assert.equal(saved.itemCount, 2);
  assert.equal(saved.totalUnits, 4);
  assert.equal(saved.items[0].quantity, 3);
  assert.equal(saved.items[0].pricing.lineTotal, 29.97);
  assert.equal(saved.items[1].pricing.lineTotal, 25);
  // Per-line answers survive the round trip
  assert.equal(saved.items[0].answers[0].answer, 'ج');
  assert.equal(saved.items[1].answers.length, 0);

  await Order.deleteOne({ _id: order._id });
});

test('the legacy fields mirror items[0] and the CART total', { skip }, async () => {
  const a = svc({ priceAmount: 9.99, title: 'تصميم شعار' });
  const b = svc({ priceAmount: 25, title: 'إعداد سيرفر' });
  const { payload } = buildOrderPayload([
    { service: a, quantity: 3, answers: [] },
    { service: b, quantity: 1, answers: [] },
  ]);

  const saved = (await Order.create(payload)).toObject();

  // service/serviceSnapshot are the REAL first service — never a synthetic
  // "cart" title, which would poison the best-sellers report
  assert.equal(String(saved.service), String(a._id));
  assert.equal(saved.serviceSnapshot.title, 'تصميم شعار');
  // amount and pricing describe the whole cart
  assert.equal(saved.amount, 54.97);
  assert.equal(saved.pricing.finalPrice, 54.97);
  assert.equal(saved.pricing.basePrice, 54.97);
  assert.equal(saved.amount, saved.pricing.finalPrice, 'amount must equal pricing.finalPrice');

  await Order.deleteOne({ _id: saved._id });
});

test('a discounted cart keeps the order-level breakdown reconciled', { skip }, async () => {
  const a = svc({
    priceAmount: 100,
    discount: { enabled: true, type: 'percent', percent: 20 },
  });
  const b = svc({ priceAmount: 50 });
  const { payload } = buildOrderPayload([
    { service: a, quantity: 2, answers: [] },
    { service: b, quantity: 1, answers: [] },
  ]);

  const saved = (await Order.create(payload)).toObject();
  const p = saved.pricing;

  assert.equal(p.basePrice, 250);
  assert.equal(p.serviceDiscountAmount, 40); // 20% off 2 × 100
  assert.equal(p.finalPrice, 210);
  assert.equal(
    round2(p.basePrice - p.serviceDiscountAmount - p.couponDiscountAmount),
    p.finalPrice
  );
  assert.equal(round2(saved.items.reduce((t, i) => t + i.pricing.lineTotal, 0)), saved.amount);

  await Order.deleteOne({ _id: saved._id });
});

test('a single-service order is indistinguishable from before, plus one item', { skip }, async () => {
  const a = svc({ priceAmount: 40, title: 'خدمة مفردة' });
  const { payload } = buildOrderPayload([{ service: a, quantity: 1, answers: [] }]);
  const saved = (await Order.create(payload)).toObject();

  assert.equal(saved.amount, 40);
  assert.equal(saved.serviceSnapshot.title, 'خدمة مفردة');
  assert.equal(saved.items.length, 1);
  assert.equal(saved.itemCount, 1);
  assert.equal(saved.totalUnits, 1);
  // The label a Discord log or order list shows is just the title
  assert.equal(orderItemsLabel(saved), 'خدمة مفردة');

  await Order.deleteOne({ _id: saved._id });
});

test('revenue aggregation is unaffected by items[] — it still reads amount', { skip }, async () => {
  const marker = new mongoose.Types.ObjectId(); // scopes the aggregation to this test
  const a = svc({ priceAmount: 30 });
  const b = svc({ priceAmount: 20 });

  const cart = buildOrderPayload([
    { service: a, quantity: 2, answers: [] },
    { service: b, quantity: 1, answers: [] },
  ]).payload;
  const single = buildOrderPayload([{ service: a, quantity: 1, answers: [] }]).payload;

  for (const p of [cart, single]) {
    p.user = marker;
    p.status = 'paid';
    p.paymentStatus = 'paid';
  }
  await Order.create([cart, single]);

  const [row] = await Order.aggregate([
    { $match: { user: marker, ...PAID_ACTIVE_MATCH } },
    { $group: { _id: null, net: { $sum: NET_AMOUNT_EXPR } } },
  ]);

  // 80 (cart: 2×30 + 20) + 30 (single) — the cart counts once, at its total
  assert.equal(row.net, 110);
  const saved = await Order.find({ user: marker }).lean();
  assert.equal(round2(saved.reduce((t, o) => t + netPaidAmount(o), 0)), 110);

  await Order.deleteMany({ user: marker });
});

test('an order written before items[] existed still reads as one line', { skip }, async () => {
  // Exactly the shape the old code produced: no items, no itemCount
  const legacy = await Order.create({
    orderNumber: `DW-LEGACY-${Date.now()}`,
    user: new mongoose.Types.ObjectId(),
    service: new mongoose.Types.ObjectId(),
    serviceSnapshot: { title: 'طلب قديم', slug: 'old' },
    answers: [{ question: 'س', answer: 'ج' }],
    amount: 75,
    pricing: { basePrice: 100, serviceDiscountAmount: 25, finalPrice: 75 },
    status: 'paid',
    paymentStatus: 'paid',
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
  });

  const saved = await Order.findById(legacy._id).lean();
  assert.deepEqual(saved.items, [], 'the default is an empty array, not undefined');

  const lines = orderItems(saved);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].quantity, 1);
  assert.equal(lines[0].serviceSnapshot.title, 'طلب قديم');
  assert.equal(lines[0].pricing.lineTotal, 75);
  assert.equal(lines[0].pricing.lineBase, 100);
  assert.equal(orderItemsLabel(saved), 'طلب قديم');

  await Order.deleteOne({ _id: legacy._id });
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
