// Pure tests for the cart pricing engine. Money math gets the randomized
// treatment at the bottom: the three reconciliation invariants must hold for
// any cart, not just the ones I thought to write down.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCartPricing,
  validateCoupon,
  couponCoversService,
  validateServiceQuantityConfig,
  MIN_PAYABLE_AMOUNT,
  MAX_PAYABLE_AMOUNT,
  round2,
} from '../lib/pricing.js';

let ids = 0;
const svc = (over = {}) => ({
  _id: `svc${(ids += 1)}`,
  title: `خدمة ${ids}`,
  priceAmount: 10,
  priceType: 'fixed',
  allowOnlinePayment: true,
  ...over,
});

const percentOff = (percent, over = {}) => ({
  ...svc(over),
  discount: { enabled: true, type: 'percent', percent },
});

const coupon = (over = {}) => ({
  code: 'C',
  active: true,
  type: 'percent',
  value: 10,
  appliesToAllServices: true,
  allowWithServiceDiscount: false,
  ...over,
});

// The three invariants that must never break
function assertReconciles(p) {
  assert.equal(p.ok, true);
  assert.equal(
    round2(p.basePrice - p.serviceDiscountAmount - p.couponDiscountAmount),
    p.finalPrice,
    'base − service discount − coupon must equal the final price'
  );
  assert.equal(
    round2(p.items.reduce((t, i) => t + i.lineTotal, 0)),
    p.finalPrice,
    'the line totals must sum to the final price'
  );
  assert.equal(
    round2(p.items.reduce((t, i) => t + i.lineCouponDiscountAmount, 0)),
    p.couponDiscountAmount,
    'the per-line coupon shares must sum to the cart coupon discount'
  );
}

test('an empty cart is refused, not priced at zero', () => {
  const p = computeCartPricing({ items: [] });
  assert.equal(p.ok, false);
  assert.match(p.message, /فارغة/);
});

test('quantity multiplies the unit price without drifting a cent', () => {
  const p = computeCartPricing({ items: [{ service: svc({ priceAmount: 9.99 }), quantity: 3 }] });
  assert.equal(p.basePrice, 29.97);
  assert.equal(p.finalPrice, 29.97);
  assert.equal(p.items[0].unitBasePrice, 9.99);
  assert.equal(p.items[0].lineTotal, 29.97);
  assert.equal(p.totalUnits, 3);
  assertReconciles(p);
});

test('several lines add up, and totals/counts describe the cart', () => {
  const p = computeCartPricing({
    items: [
      { service: svc({ priceAmount: 9.99 }), quantity: 3 },
      { service: svc({ priceAmount: 25 }), quantity: 1 },
    ],
  });
  assert.equal(p.basePrice, 54.97);
  assert.equal(p.finalPrice, 54.97);
  assert.equal(p.itemCount, 2);
  assert.equal(p.totalUnits, 4);
  assertReconciles(p);
});

test('a service discount applies per line and is derived, never rounded twice', () => {
  const p = computeCartPricing({
    items: [
      { service: percentOff(25, { priceAmount: 9.99 }), quantity: 3 },
      { service: svc({ priceAmount: 20 }), quantity: 1 },
    ],
  });
  // 9.99 → 7.49 (round2 inside getActiveServiceDiscount), ×3 = 22.47
  assert.equal(p.items[0].unitPrice, 7.49);
  assert.equal(p.items[0].lineTotal, 22.47);
  assert.equal(p.items[0].lineServiceDiscountAmount, 7.5);
  assert.equal(p.items[1].lineServiceDiscountAmount, 0);
  assert.equal(p.finalPrice, 42.47);
  assertReconciles(p);
});

test('a cart coupon applies to the whole subtotal, not to one line', () => {
  const p = computeCartPricing({
    items: [
      { service: svc({ priceAmount: 10 }), quantity: 2 },
      { service: svc({ priceAmount: 30 }), quantity: 1 },
    ],
    coupon: coupon({ value: 10 }),
  });
  assert.equal(p.basePrice, 50);
  assert.equal(p.couponDiscountAmount, 5);
  assert.equal(p.finalPrice, 45);
  assert.equal(p.couponApplied, true);
  assertReconciles(p);
});

test('quantity counts toward a percent coupon (the cart is the basis)', () => {
  const one = computeCartPricing({
    items: [{ service: svc({ priceAmount: 10 }), quantity: 1 }],
    coupon: coupon({ value: 50 }),
  });
  const five = computeCartPricing({
    items: [{ service: svc({ priceAmount: 10 }), quantity: 5 }],
    coupon: coupon({ value: 50 }),
  });
  assert.equal(one.couponDiscountAmount, 5);
  assert.equal(five.couponDiscountAmount, 25);
  assertReconciles(five);
});

test('a restricted coupon discounts ONLY the lines it covers', () => {
  const covered = svc({ priceAmount: 100 });
  const other = svc({ priceAmount: 100 });
  const p = computeCartPricing({
    items: [
      { service: covered, quantity: 1 },
      { service: other, quantity: 1 },
    ],
    coupon: coupon({ value: 10, appliesToAllServices: false, services: [covered._id] }),
  });

  assert.equal(p.couponDiscountAmount, 10, '10% of the covered line only, not of the cart');
  assert.deepEqual(p.couponAppliedTo, [String(covered._id)]);
  assert.equal(p.items[0].lineCouponDiscountAmount, 10);
  assert.equal(p.items[1].lineCouponDiscountAmount, 0, 'an uncovered line is never discounted');
  assert.equal(p.finalPrice, 190);
  assertReconciles(p);
});

test('a coupon covering nothing in the cart simply does not apply', () => {
  const p = computeCartPricing({
    items: [{ service: svc({ priceAmount: 40 }), quantity: 1 }],
    coupon: coupon({ appliesToAllServices: false, services: ['someone-else'] }),
  });
  assert.equal(p.couponApplied, false);
  assert.equal(p.finalPrice, 40);
  assertReconciles(p);
});

test('non-stacking coupon vs service discount: the customer gets the better deal', () => {
  // Service discount 50% beats a 10% coupon → coupon is NOT consumed
  const serviceWins = computeCartPricing({
    items: [{ service: percentOff(50, { priceAmount: 100 }), quantity: 1 }],
    coupon: coupon({ value: 10 }),
  });
  assert.equal(serviceWins.finalPrice, 50);
  assert.equal(serviceWins.couponApplied, false);
  assert.equal(serviceWins.note, 'service_discount_better');
  assertReconciles(serviceWins);

  // A 60% coupon beats a 50% service discount → the service discount is dropped
  const couponWins = computeCartPricing({
    items: [{ service: percentOff(50, { priceAmount: 100 }), quantity: 1 }],
    coupon: coupon({ value: 60 }),
  });
  assert.equal(couponWins.finalPrice, 40);
  assert.equal(couponWins.couponApplied, true);
  assert.equal(couponWins.serviceDiscountAmount, 0);
  assertReconciles(couponWins);
});

test('the better-deal contest is decided on the eligible lines only', () => {
  const discounted = percentOff(50, { priceAmount: 100 });
  const plain = svc({ priceAmount: 100 });
  const p = computeCartPricing({
    items: [
      { service: discounted, quantity: 1 },
      { service: plain, quantity: 1 },
    ],
    // Covers only the DISCOUNTED line, and loses the contest there
    coupon: coupon({ value: 10, appliesToAllServices: false, services: [discounted._id] }),
  });
  assert.equal(p.note, 'service_discount_better');
  assert.equal(p.items[0].lineTotal, 50, 'the eligible line keeps its service discount');
  assert.equal(p.items[1].lineTotal, 100, 'the ineligible line is untouched throughout');
  assert.equal(p.finalPrice, 150);
  assertReconciles(p);
});

test('an explicitly stackable coupon combines with the service discount', () => {
  const p = computeCartPricing({
    items: [{ service: percentOff(50, { priceAmount: 100 }), quantity: 2 }],
    coupon: coupon({ value: 10, allowWithServiceDiscount: true }),
  });
  // 100 → 50 each, ×2 = 100, then 10% off = 90
  assert.equal(p.serviceDiscountAmount, 100);
  assert.equal(p.couponDiscountAmount, 10);
  assert.equal(p.finalPrice, 90);
  assertReconciles(p);
});

test('maxDiscountAmount caps a percent coupon', () => {
  const p = computeCartPricing({
    items: [{ service: svc({ priceAmount: 100 }), quantity: 5 }],
    coupon: coupon({ value: 50, maxDiscountAmount: 30 }),
  });
  assert.equal(p.couponDiscountAmount, 30);
  assert.equal(p.finalPrice, 470);
  assertReconciles(p);
});

test('the Stripe floor is measured against the CART, not the covered slice', () => {
  const covered = svc({ priceAmount: 10 });
  const other = svc({ priceAmount: 10 });
  // A fixed 10-off coupon covering one $10 line. Against that line alone the
  // discount would be capped at 9.50; against the $20 cart it may run in full.
  const p = computeCartPricing({
    items: [
      { service: covered, quantity: 1 },
      { service: other, quantity: 1 },
    ],
    coupon: coupon({ type: 'amount', value: 10, appliesToAllServices: false, services: [covered._id] }),
  });
  assert.equal(p.couponDiscountAmount, 10);
  assert.equal(p.finalPrice, 10);
  assertReconciles(p);
});

test('a coupon can zero out the lines it covers but never bleed into the rest', () => {
  const covered = svc({ priceAmount: 10 });
  const other = svc({ priceAmount: 500 });
  const p = computeCartPricing({
    items: [
      { service: covered, quantity: 1 },
      { service: other, quantity: 1 },
    ],
    // Far more than the covered line is worth; the cart could absorb it, but
    // the coupon has no claim on the $500 line.
    coupon: coupon({ type: 'amount', value: 999, appliesToAllServices: false, services: [covered._id] }),
  });
  assert.equal(p.couponDiscountAmount, 10, 'capped at what the covered line is worth');
  assert.equal(p.items[0].lineTotal, 0);
  assert.equal(p.items[1].lineTotal, 500, 'the uncovered line pays full price');
  assert.equal(p.finalPrice, 500);
  assertReconciles(p);
});

test('a coupon can never push the cart below the Stripe floor', () => {
  const p = computeCartPricing({
    items: [{ service: svc({ priceAmount: 10 }), quantity: 1 }],
    coupon: coupon({ type: 'amount', value: 999 }),
  });
  assert.equal(p.finalPrice, MIN_PAYABLE_AMOUNT);
  assert.ok(p.couponDiscountAmount > 0);
  assertReconciles(p);
});

test('a cart above the money ceiling is refused before any coupon math', () => {
  const p = computeCartPricing({
    items: [{ service: svc({ priceAmount: MAX_PAYABLE_AMOUNT }), quantity: 2 }],
    coupon: coupon({ value: 99 }),
  });
  assert.equal(p.ok, false);
  assert.match(p.message, /الحد الأعلى/);
});

test('the per-line coupon shares split the residue instead of losing it', () => {
  // 10% of 3 × $3.33 = $0.999 → the cent has to land somewhere
  const p = computeCartPricing({
    items: [
      { service: svc({ priceAmount: 3.33 }), quantity: 1 },
      { service: svc({ priceAmount: 3.33 }), quantity: 1 },
      { service: svc({ priceAmount: 3.33 }), quantity: 1 },
    ],
    coupon: coupon({ value: 10 }),
  });
  assertReconciles(p);
});

test('live Service documents are never persisted into the result', () => {
  const p = computeCartPricing({ items: [{ service: svc(), quantity: 1 }] });
  assert.equal(p.items[0].service, undefined);
  assert.ok(p.items[0].serviceId);
});

// --- validateCoupon over a cart ---

test('minOrderAmount for one line of quantity 1 behaves exactly as before', () => {
  const service = svc({ priceAmount: 100 });
  assert.equal(validateCoupon(coupon({ minOrderAmount: 50 }), { service }).ok, true);
  assert.equal(validateCoupon(coupon({ minOrderAmount: 150 }), { service }).ok, false);
});

test('quantity now counts toward minOrderAmount', () => {
  const service = svc({ priceAmount: 30 });
  const c = coupon({ minOrderAmount: 100 });
  assert.equal(validateCoupon(c, { cartItems: [{ service, quantity: 1 }] }).ok, false);
  assert.equal(validateCoupon(c, { cartItems: [{ service, quantity: 4 }] }).ok, true);
});

test('minOrderAmount counts only the lines the coupon can touch', () => {
  const covered = svc({ priceAmount: 30 });
  const other = svc({ priceAmount: 500 });
  const c = coupon({ minOrderAmount: 100, appliesToAllServices: false, services: [covered._id] });
  const verdict = validateCoupon(c, {
    cartItems: [
      { service: covered, quantity: 1 },
      { service: other, quantity: 1 },
    ],
  });
  assert.equal(verdict.ok, false, 'an uncovered line must not unlock the threshold');
});

test('a coupon matching no line in the cart is rejected in cart language', () => {
  const verdict = validateCoupon(coupon({ appliesToAllServices: false, services: ['x'] }), {
    cartItems: [
      { service: svc(), quantity: 1 },
      { service: svc(), quantity: 1 },
    ],
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /سلتك/);
});

test('the single-service rejection message is unchanged', () => {
  const verdict = validateCoupon(coupon({ appliesToAllServices: false, services: ['x'] }), {
    service: svc(),
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.message, /للخدمة المختارة/);
});

test('couponCoversService accepts an id or a document', () => {
  const service = svc();
  const restricted = coupon({ appliesToAllServices: false, services: [service._id] });
  assert.equal(couponCoversService(restricted, service), true);
  assert.equal(couponCoversService(restricted, service._id), true);
  assert.equal(couponCoversService(restricted, svc()), false);
  assert.equal(couponCoversService(coupon(), svc()), true);
});

// --- validateServiceQuantityConfig ---

test('quantity config is only coherent on fixed-price services', () => {
  const ok = { allowQuantity: true, minQuantity: 1, maxQuantity: 5, priceType: 'fixed' };
  assert.equal(validateServiceQuantityConfig(ok), null);
  assert.match(validateServiceQuantityConfig({ ...ok, priceType: 'quote' }), /السعر الثابت/);
  assert.match(validateServiceQuantityConfig({ ...ok, priceType: 'starts_from' }), /السعر الثابت/);
  // Disabled → nothing to validate, whatever the price type
  assert.equal(validateServiceQuantityConfig({ allowQuantity: false, priceType: 'quote' }), null);
});

test('quantity bounds must be sane whole numbers within the ceiling', () => {
  const base = { allowQuantity: true, priceType: 'fixed' };
  assert.match(
    validateServiceQuantityConfig({ ...base, minQuantity: 5, maxQuantity: 2 }),
    /لا يمكن أن يتجاوز الحد الأقصى/
  );
  assert.match(
    validateServiceQuantityConfig({ ...base, minQuantity: 0, maxQuantity: 5 }),
    /أكبر من صفر/
  );
  assert.match(
    validateServiceQuantityConfig({ ...base, minQuantity: 1.5, maxQuantity: 5 }),
    /صحيحين/
  );
  assert.match(
    validateServiceQuantityConfig({ ...base, minQuantity: 1, maxQuantity: 999 }, { maxPerLine: 25 }),
    /25/
  );
});

// --- Randomized reconciliation ---

test('the reconciliation invariants hold for 300 random carts', () => {
  let seed = 20260730;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

  for (let run = 0; run < 300; run += 1) {
    const lineCount = 1 + Math.floor(rnd() * 5);
    const items = [];
    const covered = [];

    for (let i = 0; i < lineCount; i += 1) {
      const price = round2(0.5 + rnd() * 400);
      const service = svc({ priceAmount: price });
      if (rnd() < 0.4) {
        service.discount = {
          enabled: true,
          ...(rnd() < 0.5
            ? { type: 'percent', percent: 1 + Math.floor(rnd() * 98) }
            : { type: 'price', salePrice: round2(price * (0.1 + rnd() * 0.8)) }),
        };
      }
      if (rnd() < 0.6) covered.push(service._id);
      items.push({ service, quantity: 1 + Math.floor(rnd() * 25) });
    }

    const c =
      rnd() < 0.25
        ? null
        : coupon({
            type: pick(['percent', 'amount']),
            value: round2(1 + rnd() * 120),
            maxDiscountAmount: rnd() < 0.3 ? round2(rnd() * 50) : 0,
            allowWithServiceDiscount: rnd() < 0.5,
            appliesToAllServices: rnd() < 0.5,
            services: covered,
          });

    const p = computeCartPricing({ items, coupon: c });
    if (!p.ok) {
      assert.match(p.message, /الحد الأعلى/, 'the only allowed rejection is the money ceiling');
      continue;
    }

    assertReconciles(p);
    assert.ok(p.finalPrice >= MIN_PAYABLE_AMOUNT, `final ${p.finalPrice} below the Stripe floor`);
    assert.ok(p.finalPrice <= p.basePrice, 'a cart can never cost more than its base');
    for (const line of p.items) {
      assert.ok(line.lineTotal >= 0, 'no line may go negative');
      assert.ok(line.lineCouponDiscountAmount >= 0);
    }
  }
});
