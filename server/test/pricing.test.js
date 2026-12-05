import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveServiceDiscount,
  validateCoupon,
  computeOrderPricing,
  round2,
  MIN_PAYABLE_AMOUNT,
  MAX_PAYABLE_AMOUNT,
  toMinorUnits,
  isPayableAmount,
  isServicePayable,
  validateServicePricingConfig,
  validateServiceDiscountConfig,
  computeManualPricing,
  verifyPaidSession,
  formatDisplayMoney,
  buildPublicPricing,
} from '../lib/pricing.js';

const NOW = new Date('2026-07-10T12:00:00Z');
const YESTERDAY = new Date('2026-07-09T12:00:00Z');
const TOMORROW = new Date('2026-07-11T12:00:00Z');

const service = (overrides = {}, discount = null) => ({
  _id: 'svc1',
  priceType: 'fixed',
  priceAmount: 100,
  allowOnlinePayment: true,
  discount,
  ...overrides,
});

const percentDiscount = (overrides = {}) => ({
  enabled: true,
  type: 'percent',
  percent: 20,
  salePrice: 0,
  startsAt: null,
  endsAt: null,
  ...overrides,
});

const coupon = (overrides = {}) => ({
  _id: 'cpn1',
  code: 'SAVE10',
  active: true,
  deletedAt: null,
  type: 'percent',
  value: 10,
  maxDiscountAmount: 0,
  minOrderAmount: 0,
  startsAt: null,
  endsAt: null,
  maxUses: 0,
  maxUsesPerUser: 0,
  appliesToAllServices: true,
  services: [],
  allowWithServiceDiscount: false,
  ...overrides,
});

// ---------- getActiveServiceDiscount ----------

test('no discount configured → null', () => {
  assert.equal(getActiveServiceDiscount(service(), NOW), null);
});

test('disabled discount → null', () => {
  const s = service({}, percentDiscount({ enabled: false }));
  assert.equal(getActiveServiceDiscount(s, NOW), null);
});

test('active percent discount computes sale price and percent', () => {
  const s = service({}, percentDiscount());
  const d = getActiveServiceDiscount(s, NOW);
  assert.deepEqual(
    { originalAmount: d.originalAmount, finalAmount: d.finalAmount, percent: d.percent },
    { originalAmount: 100, finalAmount: 80, percent: 20 }
  );
});

test('fixed sale-price discount computes derived percent', () => {
  const s = service({}, percentDiscount({ type: 'price', salePrice: 75 }));
  const d = getActiveServiceDiscount(s, NOW);
  assert.equal(d.finalAmount, 75);
  assert.equal(d.percent, 25);
});

test('discount not started yet → null', () => {
  const s = service({}, percentDiscount({ startsAt: TOMORROW }));
  assert.equal(getActiveServiceDiscount(s, NOW), null);
});

test('expired discount → null (price reverts automatically)', () => {
  const s = service({}, percentDiscount({ endsAt: YESTERDAY }));
  assert.equal(getActiveServiceDiscount(s, NOW), null);
});

test('discount within window is active', () => {
  const s = service({}, percentDiscount({ startsAt: YESTERDAY, endsAt: TOMORROW }));
  assert.ok(getActiveServiceDiscount(s, NOW));
});

test('discount on a service without a numeric price → null', () => {
  const s = service({ priceAmount: 0 }, percentDiscount());
  assert.equal(getActiveServiceDiscount(s, NOW), null);
});

test('sale price >= base price → null (never a price increase)', () => {
  const s = service({}, percentDiscount({ type: 'price', salePrice: 120 }));
  assert.equal(getActiveServiceDiscount(s, NOW), null);
});

test('percent 100 or 0 → null', () => {
  assert.equal(getActiveServiceDiscount(service({}, percentDiscount({ percent: 100 })), NOW), null);
  assert.equal(getActiveServiceDiscount(service({}, percentDiscount({ percent: 0 })), NOW), null);
});

test('discount on a quote/starts_from service is ignored even for legacy data', () => {
  const quote = service({ priceType: 'quote', priceAmount: 50 }, percentDiscount());
  assert.equal(getActiveServiceDiscount(quote, NOW), null);
  const startsFrom = service({ priceType: 'starts_from', priceAmount: 15 }, percentDiscount());
  assert.equal(getActiveServiceDiscount(startsFrom, NOW), null);
});

// ---------- validateCoupon ----------

test('missing/deleted coupon → invalid', () => {
  assert.equal(validateCoupon(null, { now: NOW }).ok, false);
  assert.equal(validateCoupon(coupon({ deletedAt: NOW }), { now: NOW }).ok, false);
});

test('inactive coupon → invalid with Arabic message', () => {
  const v = validateCoupon(coupon({ active: false }), { now: NOW });
  assert.equal(v.ok, false);
  assert.match(v.message, /غير فعال/);
});

test('coupon not started / expired → invalid', () => {
  assert.match(validateCoupon(coupon({ startsAt: TOMORROW }), { now: NOW }).message, /لم يبدأ/);
  assert.match(validateCoupon(coupon({ endsAt: YESTERDAY }), { now: NOW }).message, /انتهت/);
});

test('global usage limit enforced against reservations', () => {
  const c = coupon({ maxUses: 5 });
  assert.equal(validateCoupon(c, { now: NOW, totalReserved: 4 }).ok, true);
  assert.match(validateCoupon(c, { now: NOW, totalReserved: 5 }).message, /استنفاد/);
});

test('per-user usage limit enforced', () => {
  const c = coupon({ maxUsesPerUser: 1 });
  assert.equal(validateCoupon(c, { now: NOW, userReserved: 0 }).ok, true);
  assert.match(validateCoupon(c, { now: NOW, userReserved: 1 }).message, /الحد الأقصى/);
});

test('service-restricted coupon rejects other services', () => {
  const c = coupon({ appliesToAllServices: false, services: ['other'] });
  const v = validateCoupon(c, { service: service(), now: NOW });
  assert.match(v.message, /غير صالح للخدمة/);
  const ok = validateCoupon(coupon({ appliesToAllServices: false, services: ['svc1'] }), {
    service: service(),
    now: NOW,
  });
  assert.equal(ok.ok, true);
});

test('minimum order amount checked against the original price', () => {
  const c = coupon({ minOrderAmount: 150 });
  const v = validateCoupon(c, { service: service(), now: NOW });
  assert.match(v.message, /حداً أدنى/);
  assert.equal(validateCoupon(coupon({ minOrderAmount: 100 }), { service: service(), now: NOW }).ok, true);
});

// ---------- computeOrderPricing ----------

test('no discount, no coupon → base price unchanged', () => {
  const p = computeOrderPricing({ service: service(), now: NOW });
  assert.equal(p.finalPrice, 100);
  assert.equal(p.serviceDiscountApplied, false);
  assert.equal(p.couponApplied, false);
});

test('direct discount only', () => {
  const p = computeOrderPricing({ service: service({}, percentDiscount()), now: NOW });
  assert.equal(p.finalPrice, 80);
  assert.equal(p.serviceDiscountAmount, 20);
  assert.equal(p.serviceDiscountPercent, 20);
});

test('percent coupon only', () => {
  const p = computeOrderPricing({ service: service(), coupon: coupon(), now: NOW });
  assert.equal(p.couponApplied, true);
  assert.equal(p.couponDiscountAmount, 10);
  assert.equal(p.finalPrice, 90);
});

test('amount coupon only', () => {
  const p = computeOrderPricing({
    service: service(),
    coupon: coupon({ type: 'amount', value: 35 }),
    now: NOW,
  });
  assert.equal(p.couponDiscountAmount, 35);
  assert.equal(p.finalPrice, 65);
});

test('percent coupon respects maxDiscountAmount cap', () => {
  const p = computeOrderPricing({
    service: service(),
    coupon: coupon({ value: 50, maxDiscountAmount: 15 }),
    now: NOW,
  });
  assert.equal(p.couponDiscountAmount, 15);
  assert.equal(p.finalPrice, 85);
});

test('final price can never go below the payable floor (never negative)', () => {
  const p = computeOrderPricing({
    service: service(),
    coupon: coupon({ type: 'amount', value: 500 }),
    now: NOW,
  });
  assert.equal(p.finalPrice, MIN_PAYABLE_AMOUNT);
  assert.ok(p.finalPrice > 0);
});

test('no stacking by default: direct discount wins when it is better', () => {
  // 20% direct (=80) vs 10% coupon (=90) → direct wins, coupon NOT consumed
  const p = computeOrderPricing({
    service: service({}, percentDiscount()),
    coupon: coupon(),
    now: NOW,
  });
  assert.equal(p.finalPrice, 80);
  assert.equal(p.couponApplied, false);
  assert.equal(p.serviceDiscountApplied, true);
  assert.equal(p.note, 'service_discount_better');
});

test('no stacking by default: coupon wins when it is better', () => {
  // 20% direct (=80) vs $40 coupon (=60) → coupon wins, direct discount dropped
  const p = computeOrderPricing({
    service: service({}, percentDiscount()),
    coupon: coupon({ type: 'amount', value: 40 }),
    now: NOW,
  });
  assert.equal(p.finalPrice, 60);
  assert.equal(p.couponApplied, true);
  assert.equal(p.serviceDiscountApplied, false);
  assert.equal(p.couponDiscountAmount, 40);
});

test('stacking allowed: coupon applies on top of the discounted price', () => {
  const p = computeOrderPricing({
    service: service({}, percentDiscount()),
    coupon: coupon({ allowWithServiceDiscount: true }),
    now: NOW,
  });
  // 100 → 80 (direct 20%) → 72 (coupon 10% of 80)
  assert.equal(p.serviceDiscountApplied, true);
  assert.equal(p.couponApplied, true);
  assert.equal(p.couponDiscountAmount, 8);
  assert.equal(p.finalPrice, 72);
});

test('expired direct discount is ignored in order pricing', () => {
  const p = computeOrderPricing({
    service: service({}, percentDiscount({ endsAt: YESTERDAY })),
    coupon: coupon(),
    now: NOW,
  });
  assert.equal(p.serviceDiscountApplied, false);
  assert.equal(p.finalPrice, 90); // only the coupon applies
});

test('rounding stays at 2 decimals', () => {
  const p = computeOrderPricing({
    service: service({ priceAmount: 19.99 }, percentDiscount({ percent: 33 })),
    now: NOW,
  });
  assert.equal(p.finalPrice, round2(19.99 * 0.67));
  assert.equal(p.finalPrice, Number(p.finalPrice.toFixed(2)));
});

// ---------- toMinorUnits ----------

test('toMinorUnits multiplies by 100 exactly once for decimal currencies', () => {
  assert.equal(toMinorUnits(25, 'usd'), 2500);
  assert.equal(toMinorUnits(19.99, 'usd'), 1999);
  assert.equal(toMinorUnits(0.5, 'eur'), 50);
});

test('toMinorUnits never multiplies zero-decimal currencies', () => {
  assert.equal(toMinorUnits(2500, 'jpy'), 2500);
  assert.equal(toMinorUnits(1000, 'krw'), 1000);
});

// ---------- isPayableAmount / isServicePayable ----------

test('isPayableAmount enforces the Stripe floor and the sanity ceiling', () => {
  assert.equal(isPayableAmount(25), true);
  assert.equal(isPayableAmount(MIN_PAYABLE_AMOUNT), true);
  assert.equal(isPayableAmount(0.3), false);
  assert.equal(isPayableAmount(0), false);
  assert.equal(isPayableAmount(-5), false);
  assert.equal(isPayableAmount(NaN), false);
  assert.equal(isPayableAmount(Infinity), false);
  assert.equal(isPayableAmount(MAX_PAYABLE_AMOUNT + 1), false);
});

test('fixed + online payment + valid amount + Stripe enabled → payable', () => {
  assert.equal(isServicePayable(service(), { stripeEnabled: true }), true);
});

test('quote services are never payable', () => {
  assert.equal(isServicePayable(service({ priceType: 'quote' }), { stripeEnabled: true }), false);
});

test('starts_from services never go straight to Stripe', () => {
  assert.equal(
    isServicePayable(service({ priceType: 'starts_from' }), { stripeEnabled: true }),
    false
  );
});

test('fixed + online but amount 0 or below the Stripe floor → not payable', () => {
  assert.equal(isServicePayable(service({ priceAmount: 0 }), { stripeEnabled: true }), false);
  assert.equal(isServicePayable(service({ priceAmount: 0.3 }), { stripeEnabled: true }), false);
  // /coupons/check and order creation share THIS function — a 0.4 service can
  // never pass the coupon preview and then fail at order creation
  assert.equal(isServicePayable(service({ priceAmount: 0.4 }), { stripeEnabled: true }), false);
});

test('Stripe disabled → nothing is payable', () => {
  assert.equal(isServicePayable(service(), { stripeEnabled: false }), false);
  assert.equal(isServicePayable(service(), {}), false);
});

// ---------- validateServicePricingConfig (admin save rules) ----------

test('save rules: fixed + online + valid amount passes', () => {
  assert.equal(
    validateServicePricingConfig({ priceType: 'fixed', allowOnlinePayment: true, priceAmount: 25 }),
    null
  );
});

test('save rules: fixed + online + priceAmount 0 is rejected', () => {
  const msg = validateServicePricingConfig({
    priceType: 'fixed',
    allowOnlinePayment: true,
    priceAmount: 0,
  });
  assert.match(String(msg), /حدّد السعر/);
});

test('save rules: fixed + online below the Stripe minimum is rejected', () => {
  const msg = validateServicePricingConfig({
    priceType: 'fixed',
    allowOnlinePayment: true,
    priceAmount: 0.3,
  });
  assert.ok(msg);
});

test('save rules: amount above the sanity ceiling is rejected', () => {
  const msg = validateServicePricingConfig({
    priceType: 'fixed',
    allowOnlinePayment: true,
    priceAmount: MAX_PAYABLE_AMOUNT + 1,
  });
  assert.match(String(msg), /الحد الأعلى/);
});

test('save rules: online payment with a non-fixed price type is rejected', () => {
  assert.ok(
    validateServicePricingConfig({ priceType: 'quote', allowOnlinePayment: true, priceAmount: 25 })
  );
  assert.ok(
    validateServicePricingConfig({
      priceType: 'starts_from',
      allowOnlinePayment: true,
      priceAmount: 25,
    })
  );
});

test('save rules: quote with no amount and no payment is the valid quote shape', () => {
  assert.equal(
    validateServicePricingConfig({ priceType: 'quote', allowOnlinePayment: false, priceAmount: 0 }),
    null
  );
});

test('save rules: quote never carries a numeric amount', () => {
  const msg = validateServicePricingConfig({
    priceType: 'quote',
    allowOnlinePayment: false,
    priceAmount: 50,
  });
  assert.match(String(msg), /عرض السعر/);
});

test('save rules: fixed and starts_from always require a positive amount', () => {
  assert.match(
    String(
      validateServicePricingConfig({ priceType: 'fixed', allowOnlinePayment: false, priceAmount: 0 })
    ),
    /حدّد السعر/
  );
  assert.match(
    String(
      validateServicePricingConfig({
        priceType: 'starts_from',
        allowOnlinePayment: false,
        priceAmount: 0,
      })
    ),
    /الحد الأدنى/
  );
});

test('save rules: starts_from with a valid minimum and payment off passes', () => {
  assert.equal(
    validateServicePricingConfig({
      priceType: 'starts_from',
      allowOnlinePayment: false,
      priceAmount: 15,
    }),
    null
  );
});

// ---------- validateServiceDiscountConfig (admin save rules) ----------

test('discount rules: enabled discount on a fixed service with an amount passes', () => {
  assert.equal(
    validateServiceDiscountConfig(percentDiscount(), { priceType: 'fixed', priceAmount: 100 }),
    null
  );
});

test('discount rules: disabled discount is always fine, whatever the type', () => {
  const off = percentDiscount({ enabled: false });
  assert.equal(validateServiceDiscountConfig(off, { priceType: 'quote', priceAmount: 0 }), null);
  assert.equal(
    validateServiceDiscountConfig(off, { priceType: 'starts_from', priceAmount: 15 }),
    null
  );
});

test('discount rules: quote and starts_from can never enable a discount', () => {
  assert.match(
    String(validateServiceDiscountConfig(percentDiscount(), { priceType: 'quote', priceAmount: 0 })),
    /السعر الثابت/
  );
  assert.match(
    String(
      validateServiceDiscountConfig(percentDiscount(), { priceType: 'starts_from', priceAmount: 15 })
    ),
    /السعر الثابت/
  );
});

test('discount rules: fixed discount still needs a positive amount and sane values', () => {
  assert.match(
    String(validateServiceDiscountConfig(percentDiscount(), { priceType: 'fixed', priceAmount: 0 })),
    /المبلغ الرقمي/
  );
  assert.match(
    String(
      validateServiceDiscountConfig(percentDiscount({ percent: 0 }), {
        priceType: 'fixed',
        priceAmount: 100,
      })
    ),
    /نسبة الخصم/
  );
  assert.match(
    String(
      validateServiceDiscountConfig(percentDiscount({ type: 'price', salePrice: 120 }), {
        priceType: 'fixed',
        priceAmount: 100,
      })
    ),
    /السعر المخفّض/
  );
});

// ---------- computeManualPricing (admin order pricing) ----------

test('manual pricing: plain base amount', () => {
  const r = computeManualPricing({ baseAmount: 40 });
  assert.deepEqual(r, { ok: true, basePrice: 40, manualDiscountAmount: 0, finalPrice: 40 });
});

test('manual pricing: percent discount', () => {
  const r = computeManualPricing({ baseAmount: 100, discountType: 'percent', discountValue: 15 });
  assert.equal(r.ok, true);
  assert.equal(r.manualDiscountAmount, 15);
  assert.equal(r.finalPrice, 85);
});

test('manual pricing: fixed-amount discount', () => {
  const r = computeManualPricing({ baseAmount: 100, discountType: 'amount', discountValue: 30 });
  assert.equal(r.finalPrice, 70);
});

test('manual pricing: discount is clamped at the payable floor, never negative', () => {
  const r = computeManualPricing({ baseAmount: 10, discountType: 'amount', discountValue: 999 });
  assert.equal(r.ok, true);
  assert.equal(r.finalPrice, MIN_PAYABLE_AMOUNT);
});

test('manual pricing: rejects NaN/Infinity/negative/zero/strings', () => {
  for (const bad of [NaN, Infinity, -Infinity, -5, 0, 'abc', undefined, null]) {
    assert.equal(computeManualPricing({ baseAmount: bad }).ok, false, `baseAmount=${bad}`);
  }
  assert.equal(
    computeManualPricing({ baseAmount: 50, discountType: 'percent', discountValue: 100 }).ok,
    false
  );
  assert.equal(
    computeManualPricing({ baseAmount: 50, discountType: 'amount', discountValue: -1 }).ok,
    false
  );
  assert.equal(
    computeManualPricing({ baseAmount: 50, discountType: 'weird', discountValue: 1 }).ok,
    false
  );
});

test('manual pricing: below floor and above ceiling are rejected', () => {
  assert.equal(computeManualPricing({ baseAmount: 0.3 }).ok, false);
  assert.equal(computeManualPricing({ baseAmount: MAX_PAYABLE_AMOUNT + 0.01 }).ok, false);
});

test('manual pricing: amounts stay at 2 decimals', () => {
  const r = computeManualPricing({ baseAmount: 19.999, discountType: 'percent', discountValue: 33 });
  assert.equal(r.basePrice, 20);
  assert.equal(r.finalPrice, Number(r.finalPrice.toFixed(2)));
});

// ---------- verifyPaidSession (webhook defense) ----------

const paidOrder = (overrides = {}) => ({
  amount: 25,
  currency: 'usd',
  pricingVersion: 2,
  ...overrides,
});

test('webhook verify: matching amount/currency/version passes', () => {
  const v = verifyPaidSession(paidOrder(), {
    amount_total: 2500,
    currency: 'usd',
    metadata: { pricingVersion: '2' },
  });
  assert.equal(v.ok, true);
});

test('webhook verify: wrong amount is refused', () => {
  const v = verifyPaidSession(paidOrder(), {
    amount_total: 2600,
    currency: 'usd',
    metadata: { pricingVersion: '2' },
  });
  assert.equal(v.ok, false);
  assert.match(v.reason, /amount mismatch/);
});

test('webhook verify: wrong currency is refused', () => {
  const v = verifyPaidSession(paidOrder(), {
    amount_total: 2500,
    currency: 'eur',
    metadata: { pricingVersion: '2' },
  });
  assert.equal(v.ok, false);
  assert.match(v.reason, /currency mismatch/);
});

test('webhook verify: a session from an older pricing version is refused', () => {
  const v = verifyPaidSession(paidOrder({ pricingVersion: 3 }), {
    amount_total: 2500,
    currency: 'usd',
    metadata: { pricingVersion: '2' },
  });
  assert.equal(v.ok, false);
  assert.match(v.reason, /pricing version mismatch/);
});

test('webhook verify: legacy session without version metadata is judged on amount+currency', () => {
  const ok = verifyPaidSession(paidOrder({ pricingVersion: undefined }), {
    amount_total: 2500,
    currency: 'usd',
    metadata: {},
  });
  assert.equal(ok.ok, true);
  const bad = verifyPaidSession(paidOrder({ pricingVersion: undefined }), {
    amount_total: 100,
    currency: 'usd',
    metadata: {},
  });
  assert.equal(bad.ok, false);
});

test('webhook verify: missing session or amount_total fails closed', () => {
  assert.equal(verifyPaidSession(paidOrder(), null).ok, false);
  assert.equal(
    verifyPaidSession(paidOrder(), { currency: 'usd', metadata: { pricingVersion: '2' } }).ok,
    false
  );
});

test('webhook verify: zero-decimal currency amounts are compared without multiplying', () => {
  const v = verifyPaidSession(paidOrder({ amount: 2500, currency: 'jpy' }), {
    amount_total: 2500,
    currency: 'jpy',
    metadata: { pricingVersion: '2' },
  });
  assert.equal(v.ok, true);
});

// ---------- formatDisplayMoney / buildPublicPricing ----------

test('formatDisplayMoney uses the configured currency, not a hardcoded $', () => {
  assert.equal(formatDisplayMoney(25, 'usd'), '$25');
  assert.equal(formatDisplayMoney(25.5, 'eur'), '€25.50');
  assert.equal(formatDisplayMoney(25, 'sar'), 'ر.س25');
  assert.equal(formatDisplayMoney(37, 'ils'), '₪37');
  // A currency outside the symbol table degrades to "amount CODE"
  assert.equal(formatDisplayMoney(25, 'xyz'), '25 XYZ');
});

test('public pricing: fixed service derives the display from priceAmount', () => {
  const p = buildPublicPricing(service({ price: 'نص قديم مضلل' }), {
    stripeEnabled: true,
    currency: 'usd',
  });
  assert.equal(p.displayPrice, '$100');
  assert.equal(p.displayOriginalPrice, 100);
  assert.equal(p.displayFinalPrice, 100);
  assert.equal(p.payable, true);
  assert.equal(p.hasActiveDiscount, false);
});

test('public pricing: starts_from prefixes the derived amount and is never payable', () => {
  const p = buildPublicPricing(service({ priceType: 'starts_from', priceAmount: 15 }), {
    stripeEnabled: true,
    currency: 'usd',
  });
  assert.equal(p.displayPrice, 'يبدأ من $15');
  assert.equal(p.payable, false);
});

test('public pricing: quote shows حسب الطلب and exposes no numbers', () => {
  const p = buildPublicPricing(service({ priceType: 'quote' }), {
    stripeEnabled: true,
    currency: 'usd',
  });
  assert.equal(p.displayPrice, 'حسب الطلب');
  assert.equal(p.displayOriginalPrice, null);
  assert.equal(p.displayFinalPrice, null);
  assert.equal(p.payable, false);
});

test('public pricing: quote with legacy amount + discount still exposes nothing', () => {
  const p = buildPublicPricing(
    service({ priceType: 'quote', priceAmount: 50 }, percentDiscount()),
    { stripeEnabled: true, currency: 'usd', now: NOW }
  );
  assert.equal(p.displayPrice, 'حسب الطلب');
  assert.equal(p.displayOriginalPrice, null);
  assert.equal(p.displayFinalPrice, null);
  assert.equal(p.hasActiveDiscount, false);
  assert.equal(p.payable, false);
});

test('public pricing: starts_from shows the minimum and ignores a legacy discount', () => {
  const p = buildPublicPricing(
    service({ priceType: 'starts_from', priceAmount: 15 }, percentDiscount()),
    { stripeEnabled: true, currency: 'usd', now: NOW }
  );
  assert.equal(p.displayPrice, 'يبدأ من $15');
  assert.equal(p.displayOriginalPrice, 15);
  assert.equal(p.displayFinalPrice, 15); // never a discounted number
  assert.equal(p.hasActiveDiscount, false);
  assert.equal(p.payable, false);
});

test('public pricing: legacy text price without a numeric amount is shown as-is and NOT payable', () => {
  const p = buildPublicPricing(
    service({ priceAmount: 0, price: 'يبدأ من 15$', priceType: 'fixed' }),
    { stripeEnabled: true, currency: 'usd' }
  );
  assert.equal(p.displayPrice, 'يبدأ من 15$'); // displayed as-is, never parsed
  assert.equal(p.displayFinalPrice, null);
  assert.equal(p.payable, false);
});

test('public pricing: active discount flows into the derived display', () => {
  const p = buildPublicPricing(service({}, percentDiscount()), {
    stripeEnabled: true,
    currency: 'usd',
    now: NOW,
  });
  assert.equal(p.hasActiveDiscount, true);
  assert.equal(p.displayOriginalPrice, 100);
  assert.equal(p.displayFinalPrice, 80);
  assert.equal(p.displayPrice, '$80');
});

test('public pricing: exposes only customer-safe keys (no priceAmount/discount internals)', () => {
  const p = buildPublicPricing(service({}, percentDiscount()), {
    stripeEnabled: true,
    currency: 'usd',
    now: NOW,
  });
  assert.deepEqual(Object.keys(p).sort(), [
    'currency',
    'displayFinalPrice',
    'displayOriginalPrice',
    'displayPrice',
    'displayPriceKind',
    'hasActiveDiscount',
    'payable',
    'priceType',
  ]);
});
