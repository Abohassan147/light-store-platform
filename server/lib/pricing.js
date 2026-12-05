// Pricing engine — the ONLY place order amounts are computed.
// Pure functions (no DB access) so the math is unit-testable; the routes
// load documents/usage counts and pass them in. All customer-facing
// messages are Arabic, matching the rest of the API.

// Stripe rejects charges under $0.50 — a coupon can shrink a price down to
// this floor but never below it (and therefore never negative).
export const MIN_PAYABLE_AMOUNT = 0.5;

// Sanity ceiling against fat-finger admin input (2500 instead of 25). Any
// amount above this is far outside what the store sells and is rejected.
export const MAX_PAYABLE_AMOUNT = 100000;

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Stripe currencies charged in whole units (no cents) — multiplying by 100
// for these would charge 100× the intended price.
const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);

// Converts a major-unit amount to Stripe's smallest currency unit.
// The ONLY place the ×100 conversion lives — checkout creation and webhook
// verification both use it, so they can never disagree.
export function toMinorUnits(amount, currency = 'usd') {
  const n = round2(amount);
  return ZERO_DECIMAL_CURRENCIES.has(String(currency).toLowerCase())
    ? Math.round(n)
    : Math.round(n * 100);
}

// Minor units per major unit (100 for cent currencies, 1 for zero-decimal
// ones) — for integer allocation math that must match toMinorUnits.
export function minorUnitFactor(currency = 'usd') {
  return ZERO_DECIMAL_CURRENCIES.has(String(currency).toLowerCase()) ? 1 : 100;
}

// A finite amount Stripe will actually accept (floor and sanity ceiling).
// USD-denominated — all catalog/pricing math runs in the USD base.
export function isPayableAmount(n) {
  return Number.isFinite(n) && n >= MIN_PAYABLE_AMOUNT && n <= MAX_PAYABLE_AMOUNT;
}

// Stripe's published per-currency minimum charge (major units) for the
// currencies this store can present. Checked at the CHARGE boundary — after
// the USD total is converted to the presentment currency. Unknown codes get
// a conservative floor rather than a Stripe decline at checkout.
const STRIPE_MIN_CHARGE = {
  usd: 0.5, eur: 0.5, gbp: 0.3, ils: 2, aed: 2, sar: 2,
  cad: 0.5, aud: 0.5, chf: 0.5, jpy: 50,
};
export function minPayable(currency = 'usd') {
  return STRIPE_MIN_CHARGE[String(currency).toLowerCase()] ?? 2;
}

// THE single payable rule — the public API, order creation and the coupon
// preview all call this, so the storefront can never promise a payment
// path the server will not honor.
export function isServicePayable(service, { stripeEnabled = false } = {}) {
  return (
    stripeEnabled === true &&
    service?.priceType === 'fixed' &&
    service?.allowOnlinePayment === true &&
    isPayableAmount(round2(service.priceAmount))
  );
}

// Save-time guard for the admin panel — the pricing model is exactly three
// coherent shapes and nothing else is ever stored:
//   fixed       → positive amount required; online payment allowed
//   starts_from → positive minimum required; NO online payment, no discount
//   quote       → no amount at all; NO online payment, no discount
// Arabic message or null when the configuration is coherent.
export function validateServicePricingConfig({ priceType, allowOnlinePayment, priceAmount }) {
  const amount = round2(priceAmount);
  if (allowOnlinePayment && priceType !== 'fixed') {
    return 'الدفع الإلكتروني متاح فقط للخدمات ذات السعر الثابت — غيّر نوع التسعير أو عطّل الدفع الإلكتروني';
  }
  if (priceType === 'quote') {
    if (amount > 0) {
      return 'خدمة عرض السعر لا تحتاج مبلغاً رقمياً عند إنشائها — يُحدد السعر النهائي من صفحة الطلب بعد مراجعة المتطلبات';
    }
    return null;
  }
  if (!Number.isFinite(amount) || !(amount > 0)) {
    return priceType === 'starts_from'
      ? 'حدّد الحد الأدنى للسعر — يظهر للعميل بصيغة «يبدأ من $X»'
      : 'حدّد السعر بالدولار — هذا هو السعر الذي يظهر للعميل ويُستخدم في الدفع';
  }
  if (amount > MAX_PAYABLE_AMOUNT) {
    return `المبلغ الرقمي يتجاوز الحد الأعلى المسموح (${MAX_PAYABLE_AMOUNT}) — تأكد من صحة الإدخال`;
  }
  if (allowOnlinePayment && amount < MIN_PAYABLE_AMOUNT) {
    return `الدفع الإلكتروني يتطلب مبلغاً رقمياً لا يقل عن ${MIN_PAYABLE_AMOUNT} — عدّل السعر أو عطّل الدفع الإلكتروني`;
  }
  return null;
}

// Save-time guard for the direct service discount: discounts exist ONLY on
// fixed-price services — quote/starts_from prices are set manually per order,
// so an automatic discount there has nothing real to apply to.
// Arabic message or null when the discount config is coherent.
export function validateServiceDiscountConfig(discount, { priceType, priceAmount } = {}) {
  if (!discount?.enabled) return null;
  if (priceType !== 'fixed') {
    return 'التخفيضات متاحة فقط للخدمات ذات السعر الثابت — خدمات «يبدأ من» و«عرض السعر» يُحدد سعرها النهائي من صفحة الطلب';
  }
  if (!(priceAmount > 0)) {
    return 'التخفيض المباشر يتطلب تحديد المبلغ الرقمي للخدمة (أكبر من صفر) أولاً';
  }
  if (discount.type === 'percent' && !(discount.percent > 0 && discount.percent < 100)) {
    return 'نسبة الخصم يجب أن تكون بين 1 و 99';
  }
  if (discount.type === 'price' && !(discount.salePrice > 0 && discount.salePrice < priceAmount)) {
    return 'السعر المخفّض يجب أن يكون أكبر من صفر وأقل من السعر الأصلي';
  }
  if (discount.startsAt && discount.endsAt && discount.endsAt <= discount.startsAt) {
    return 'تاريخ نهاية العرض يجب أن يكون بعد تاريخ بدايته';
  }
  return null;
}

// Save-time guard for the per-service quantity configuration. Multi-quantity
// only makes sense where there is a unit price to multiply — a «يبدأ من» or
// «حسب الطلب» service is priced per order, by hand.
// Arabic message or null when the configuration is coherent.
export function validateServiceQuantityConfig(
  { allowQuantity, minQuantity, maxQuantity, priceType } = {},
  { maxPerLine = 25 } = {}
) {
  if (!allowQuantity) return null;
  if (priceType !== 'fixed') {
    return 'تعدد الكمية متاح فقط للخدمات ذات السعر الثابت — خدمات «يبدأ من» و«عرض السعر» يُحدد سعرها لكل طلب';
  }
  const min = Number(minQuantity);
  const max = Number(maxQuantity);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < 1) {
    return 'حدّي الكمية يجب أن يكونا رقمين صحيحين أكبر من صفر';
  }
  if (min > max) return 'الحد الأدنى للكمية لا يمكن أن يتجاوز الحد الأقصى';
  if (max > maxPerLine) return `الحد الأقصى للكمية لا يمكن أن يتجاوز ${maxPerLine}`;
  return null;
}

// Admin-approved manual price for a quote/starts_from/legacy order.
// Optional manual discount (fixed amount or percent) clamped so the final
// price never drops below the Stripe floor. Returns { ok:false, message }
// (Arabic) or { ok:true, basePrice, manualDiscountAmount, finalPrice }.
export function computeManualPricing({ baseAmount, discountType = '', discountValue = 0 } = {}) {
  const base = round2(baseAmount);
  if (!Number.isFinite(base) || !(base > 0)) {
    return { ok: false, message: 'السعر الأساسي يجب أن يكون رقماً موجباً صالحاً' };
  }
  if (base < MIN_PAYABLE_AMOUNT) {
    return { ok: false, message: `السعر الأساسي لا يمكن أن يقل عن ${MIN_PAYABLE_AMOUNT}` };
  }
  if (base > MAX_PAYABLE_AMOUNT) {
    return { ok: false, message: `السعر يتجاوز الحد الأعلى المسموح (${MAX_PAYABLE_AMOUNT}) — تأكد من صحة الإدخال` };
  }

  let discount = 0;
  if (discountType === 'percent') {
    const p = Number(discountValue);
    if (!Number.isFinite(p) || p < 0 || p >= 100) {
      return { ok: false, message: 'نسبة الخصم اليدوي يجب أن تكون بين 0 و 99' };
    }
    discount = (base * p) / 100;
  } else if (discountType === 'amount') {
    const v = Number(discountValue);
    if (!Number.isFinite(v) || v < 0) {
      return { ok: false, message: 'مبلغ الخصم اليدوي يجب أن يكون رقماً غير سالب' };
    }
    discount = v;
  } else if (discountType) {
    return { ok: false, message: 'نوع الخصم اليدوي غير معروف' };
  }

  discount = round2(Math.min(discount, Math.max(0, base - MIN_PAYABLE_AMOUNT)));
  return {
    ok: true,
    basePrice: base,
    manualDiscountAmount: discount,
    finalPrice: round2(base - discount),
  };
}

// Converts a computeCartPricing result (USD) into a presentment currency.
// Money fields only — quantities, flags and notes pass through. Every figure
// is rounded individually, so per-line sums may drift ±0.01 from the
// converted finalPrice; that is display drift only, the charged amount is
// exactly the converted finalPrice. rate=1 returns the input untouched.
const LINE_MONEY_FIELDS = [
  'unitBasePrice', 'unitPrice', 'lineBase',
  'lineServiceDiscountAmount', 'lineCouponDiscountAmount', 'lineTotal',
];
const TOTAL_MONEY_FIELDS = [
  'basePrice', 'serviceDiscountAmount', 'couponDiscountAmount', 'finalPrice',
];
export function convertPricingResult(pricing, rate = 1) {
  const fx = Number(rate);
  if (!pricing?.ok || !Number.isFinite(fx) || fx <= 0 || fx === 1) return pricing;
  const out = { ...pricing };
  for (const key of TOTAL_MONEY_FIELDS) {
    if (Number.isFinite(Number(out[key]))) out[key] = round2(Number(out[key]) * fx);
  }
  if (Array.isArray(out.items)) {
    out.items = out.items.map((line) => {
      const next = { ...line };
      for (const key of LINE_MONEY_FIELDS) {
        if (Number.isFinite(Number(next[key]))) next[key] = round2(Number(next[key]) * fx);
      }
      return next;
    });
  }
  return out;
}

// Defensive gate before an order is ever marked paid: the Stripe session
// must charge exactly the order's snapshotted amount, in the order's
// currency, for the order's CURRENT pricing version. Sessions created
// before the pricingVersion feature carry no version metadata and are
// judged on amount+currency alone (backwards compatible).
export function verifyPaidSession(order, session) {
  if (!session) return { ok: false, reason: 'missing session payload' };

  const sessionVersion = session.metadata?.pricingVersion;
  const orderVersion = String(order.pricingVersion ?? 1);
  if (sessionVersion != null && String(sessionVersion) !== orderVersion) {
    return {
      ok: false,
      reason: `pricing version mismatch (session=${sessionVersion}, order=${orderVersion})`,
    };
  }

  if (typeof session.amount_total !== 'number') {
    return { ok: false, reason: 'session has no amount_total' };
  }
  const expected = toMinorUnits(order.amount, order.currency);
  if (session.amount_total !== expected) {
    return {
      ok: false,
      reason: `amount mismatch (session=${session.amount_total}, expected=${expected})`,
    };
  }

  if (
    session.currency &&
    String(session.currency).toLowerCase() !== String(order.currency || '').toLowerCase()
  ) {
    return {
      ok: false,
      reason: `currency mismatch (session=${session.currency}, order=${order.currency})`,
    };
  }

  return { ok: true };
}

// Server-side display formatting for the derived storefront price string.
const CURRENCY_SYMBOLS = { usd: '$', eur: '€', gbp: '£', ils: '₪', aed: 'د.إ', sar: 'ر.س' };
export function formatDisplayMoney(amount, currency = 'usd') {
  const n = round2(amount);
  const text = Number.isInteger(n) ? String(n) : n.toFixed(2);
  const symbol = CURRENCY_SYMBOLS[String(currency).toLowerCase()];
  return symbol ? `${symbol}${text}` : `${text} ${String(currency).toUpperCase()}`;
}

// Customer-safe pricing block for the public services API. The display
// string is DERIVED from priceAmount/priceType — the legacy free-text
// `price` is only a fallback for old services that never got a numeric
// amount (never parsed, only displayed as-is; such services are not payable).
// `rate` converts the stored USD amounts into the presentment `currency`
// (1 keeps them as-is). Callers get it from lib/fx.js getRate(currency).
export function buildPublicPricing(service, { stripeEnabled = false, currency = 'usd', rate = 1, now = new Date() } = {}) {
  const priceType = service?.priceType || 'quote';
  const fx = Number.isFinite(Number(rate)) && Number(rate) > 0 ? Number(rate) : 1;
  const amount = round2(round2(service?.priceAmount) * fx);
  const hasAmount = Number.isFinite(amount) && amount > 0;
  const active = getActiveServiceDiscount(service, now);
  const finalAmount = active ? round2(active.finalAmount * fx) : amount;

  let displayPrice;
  if (priceType === 'quote') {
    displayPrice = 'حسب الطلب';
  } else if (!hasAmount) {
    displayPrice = String(service?.price || 'حسب الطلب');
  } else if (priceType === 'starts_from') {
    displayPrice = `يبدأ من ${formatDisplayMoney(finalAmount, currency)}`;
  } else {
    displayPrice = formatDisplayMoney(finalAmount, currency);
  }

  const exposeNumbers = priceType !== 'quote' && hasAmount;
  return {
    displayPrice,
    // Structured twin of displayPrice so a localized client can compose its
    // own label ("Starts from …" / "On request") instead of parsing the
    // Arabic string: quote | custom_text (legacy free-text price) |
    // starts_from | fixed.
    displayPriceKind:
      priceType === 'quote'
        ? 'quote'
        : !hasAmount
          ? 'custom_text'
          : priceType === 'starts_from'
            ? 'starts_from'
            : 'fixed',
    displayOriginalPrice: exposeNumbers ? amount : null,
    displayFinalPrice: exposeNumbers ? finalAmount : null,
    currency,
    priceType,
    payable: isServicePayable(service, { stripeEnabled }),
    hasActiveDiscount: !!active,
  };
}

// Active direct discount on a service, or null when there is none.
// null covers: a non-fixed price type (quote/starts_from never show discount
// numbers, even for legacy data saved before that rule existed), disabled,
// outside the start/end window, no numeric base price, or values that would
// not actually reduce the price. Expired offers therefore fall back to the
// original price automatically — no cron needed.
export function getActiveServiceDiscount(service, now = new Date()) {
  if (service?.priceType !== 'fixed') return null;
  const d = service?.discount;
  if (!d?.enabled) return null;
  if (d.startsAt && now < new Date(d.startsAt)) return null;
  if (d.endsAt && now > new Date(d.endsAt)) return null;

  const base = round2(service.priceAmount);
  if (!(base > 0)) return null;

  let finalAmount;
  if (d.type === 'price') {
    const sale = round2(d.salePrice);
    if (!(sale > 0) || sale >= base) return null;
    finalAmount = sale;
  } else {
    const percent = Number(d.percent);
    if (!(percent > 0) || percent >= 100) return null;
    finalAmount = round2(base * (1 - percent / 100));
    if (!(finalAmount < base)) return null;
  }

  return {
    originalAmount: base,
    finalAmount,
    percent: Math.round((1 - finalAmount / base) * 100),
    startsAt: d.startsAt || null,
    endsAt: d.endsAt || null,
  };
}

// Does this coupon cover this service at all? Exported so the cart preview can
// tell the customer WHICH lines a partially-applicable coupon touched.
export function couponCoversService(coupon, service) {
  if (coupon?.appliesToAllServices) return true;
  const serviceId = String(service?._id ?? service);
  return (coupon?.services || []).some((s) => String(s) === serviceId);
}

// Normalizes the two accepted shapes into cart lines. `service` (a single
// document) stays supported because the single-service order flow — and
// test/coupons.integration.test.js — pass it.
const asCartLines = (cartItems, service) => {
  if (Array.isArray(cartItems) && cartItems.length) return cartItems;
  return service ? [{ service, quantity: 1 }] : [];
};

// Validates a coupon against a service (or a whole cart) + usage counts
// (loaded by the caller). Returns { ok: true } or { ok: false, code, message,
// params? } with an Arabic reason and a stable machine code.
// `totalReserved`/`userReserved` count orders that are pending or paid with
// this coupon — reservations, so parallel checkout sessions can't over-redeem.
export function validateCoupon(
  coupon,
  { service, cartItems, now = new Date(), totalReserved = 0, userReserved = 0 } = {}
) {
  // code = stable machine-readable twin of the Arabic message (additive —
  // the client translates known codes, falls back to the message)
  const fail = (code, message, params) => ({ ok: false, code, message, ...(params ? { params } : {}) });

  if (!coupon || coupon.deletedAt) return fail('coupon_invalid', 'كود الخصم غير صحيح');
  if (!coupon.active) return fail('coupon_inactive', 'هذا الكوبون غير فعال حالياً');
  if (coupon.startsAt && now < new Date(coupon.startsAt)) {
    return fail('coupon_not_started', 'هذا الكوبون لم يبدأ بعد');
  }
  if (coupon.endsAt && now > new Date(coupon.endsAt)) {
    return fail('coupon_expired', 'انتهت صلاحية هذا الكوبون');
  }
  if (coupon.maxUses > 0 && totalReserved >= coupon.maxUses) {
    return fail('coupon_exhausted', 'تم استنفاد عدد استخدامات هذا الكوبون');
  }
  if (coupon.maxUsesPerUser > 0 && userReserved >= coupon.maxUsesPerUser) {
    return fail('coupon_user_limit', 'لقد استخدمت هذا الكوبون الحد الأقصى المسموح من المرات');
  }

  const lines = asCartLines(cartItems, service);
  if (lines.length) {
    const eligible = lines.filter((line) => couponCoversService(coupon, line.service));
    if (!eligible.length) {
      return lines.length === 1
        ? fail('coupon_not_for_service', 'هذا الكوبون غير صالح للخدمة المختارة')
        : fail('coupon_not_for_cart', 'هذا الكوبون غير صالح لأي خدمة في سلتك');
    }
    // Measured on the ORIGINAL prices of the lines the coupon can actually
    // touch: an uncovered line must not unlock a threshold for a coupon that
    // cannot apply to it. For one line of quantity 1 this is exactly the old
    // round2(service.priceAmount).
    const base = round2(
      eligible.reduce(
        (sum, line) => sum + round2(round2(line.service?.priceAmount) * (line.quantity || 1)),
        0
      )
    );
    if (coupon.minOrderAmount > 0 && base < coupon.minOrderAmount) {
      return fail(
        'coupon_min_order',
        `هذا الكوبون يتطلب حداً أدنى لقيمة الطلب قدره $${coupon.minOrderAmount}`,
        { min: coupon.minOrderAmount }
      );
    }
  }
  return { ok: true };
}

// The coupon's own arithmetic over a basis: percent/amount plus its
// maxDiscountAmount cap. Deliberately does NOT apply the Stripe floor — that
// belongs to the CHARGE, and the charge is the whole order. For a
// single-service order the basis IS the charge (couponDiscountOn below); for a
// cart the coupon may only cover part of it, so computeCartPricing clamps
// against the cart total instead.
function rawCouponDiscount(coupon, basis) {
  let discount =
    coupon.type === 'percent' ? (basis * Number(coupon.value)) / 100 : Number(coupon.value);
  if (coupon.type === 'percent' && coupon.maxDiscountAmount > 0) {
    discount = Math.min(discount, coupon.maxDiscountAmount);
  }
  return Math.max(0, discount);
}

// Coupon discount over a given basis, clamped so the payable amount never
// drops below MIN_PAYABLE_AMOUNT (and can never go negative).
function couponDiscountOn(coupon, basis) {
  const discount = Math.min(
    rawCouponDiscount(coupon, basis),
    Math.max(0, basis - MIN_PAYABLE_AMOUNT)
  );
  return round2(Math.max(0, discount));
}

// Computes the full pricing breakdown for an order.
// Stacking rule: a coupon combines with a direct discount ONLY when the
// coupon explicitly allows it (allowWithServiceDiscount). Otherwise the
// better of the two deals wins — always in the customer's favor.
// The caller must validate the coupon BEFORE calling this.
export function computeOrderPricing({ service, coupon = null, now = new Date() }) {
  const base = round2(service.priceAmount);
  const serviceDiscount = getActiveServiceDiscount(service, now);
  const priceAfterServiceDiscount = serviceDiscount ? serviceDiscount.finalAmount : base;

  const result = {
    basePrice: base,
    serviceDiscountApplied: !!serviceDiscount,
    serviceDiscountPercent: serviceDiscount?.percent || 0,
    serviceDiscountAmount: serviceDiscount ? round2(base - serviceDiscount.finalAmount) : 0,
    couponApplied: false,
    couponDiscountAmount: 0,
    finalPrice: priceAfterServiceDiscount,
    // 'service_discount_better' → a valid coupon was provided but the direct
    // offer already beats it, so the coupon was not consumed
    note: '',
  };

  if (!coupon) return result;

  if (serviceDiscount && !coupon.allowWithServiceDiscount) {
    const couponFinal = round2(base - couponDiscountOn(coupon, base));
    if (couponFinal < priceAfterServiceDiscount) {
      result.serviceDiscountApplied = false;
      result.serviceDiscountPercent = 0;
      result.serviceDiscountAmount = 0;
      result.couponApplied = true;
      result.couponDiscountAmount = round2(base - couponFinal);
      result.finalPrice = couponFinal;
    } else {
      result.note = 'service_discount_better';
    }
    return result;
  }

  const discount = couponDiscountOn(coupon, priceAfterServiceDiscount);
  if (discount > 0) {
    result.couponApplied = true;
    result.couponDiscountAmount = discount;
    result.finalPrice = round2(priceAfterServiceDiscount - discount);
  }
  return result;
}

// Splits `totalCents` across `weights` so the parts sum EXACTLY to the total —
// largest remainder, so the rounding residue lands on the biggest lines rather
// than vanishing. Used only for the per-line display share of a cart coupon.
function allocateByWeight(totalCents, weights) {
  const parts = weights.map(() => 0);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (totalCents <= 0 || parts.length === 0) return parts;
  if (sum <= 0) {
    parts[0] = totalCents;
    return parts;
  }

  const remainders = [];
  let assigned = 0;
  weights.forEach((w, i) => {
    const exact = (totalCents * w) / sum;
    parts[i] = Math.floor(exact);
    assigned += parts[i];
    remainders.push({ i, frac: exact - parts[i] });
  });

  remainders.sort((a, b) => b.frac - a.frac);
  for (let k = 0; assigned < totalCents; k += 1, assigned += 1) {
    parts[remainders[k % remainders.length].i] += 1;
  }
  return parts;
}

/* Cart pricing — the multi-line counterpart of computeOrderPricing.
   `items` is [{ service, quantity }] with FULL Service documents (the caller
   loads them and has already validated the coupon).

   Returns { ok: false, code, message, params? } when the cart is
   unchargeable, otherwise
   { ok: true, items, basePrice, serviceDiscountAmount, couponDiscountAmount,
     finalPrice, ... }.

   Invariants the tests enforce:
     basePrice − serviceDiscountAmount − couponDiscountAmount === finalPrice
     Σ items[].lineTotal                                      === finalPrice
     Σ items[].lineCouponDiscountAmount                       === couponDiscountAmount */
export function computeCartPricing({ items = [], coupon = null, now = new Date(), currency = 'usd' } = {}) {
  if (!items.length) {
    return { ok: false, code: 'cart_empty', message: 'سلتك فارغة — أضف خدمة واحدة على الأقل' };
  }

  // Per line: compute both endpoints and DERIVE the discount as their
  // difference. Rounding the discount independently would let the three
  // numbers stop reconciling by a cent.
  const lines = items.map(({ service, quantity }) => {
    const qty = Number(quantity) || 1;
    const unitBasePrice = round2(service.priceAmount);
    const active = getActiveServiceDiscount(service, now);
    const unitPrice = active ? active.finalAmount : unitBasePrice;
    const lineBase = round2(unitBasePrice * qty);
    const lineAfterSD = round2(unitPrice * qty);
    return {
      service,
      serviceId: String(service._id),
      quantity: qty,
      unitBasePrice,
      unitPrice,
      serviceDiscountApplied: !!active,
      serviceDiscountPercent: active?.percent || 0,
      lineBase,
      lineServiceDiscountAmount: round2(lineBase - lineAfterSD),
      lineCouponDiscountAmount: 0,
      lineTotal: lineAfterSD,
    };
  });

  const sum = (fn) => round2(lines.reduce((total, line) => total + fn(line), 0));

  // Ceiling BEFORE any coupon math, so the message is about the cart the
  // customer built rather than about a discount that never got a chance.
  if (sum((l) => l.lineBase) > MAX_PAYABLE_AMOUNT) {
    return {
      ok: false,
      code: 'cart_total_too_high',
      message: 'إجمالي السلة يتجاوز الحد الأعلى المسموح — قلّل الكمية أو عدد الخدمات',
      params: { max: MAX_PAYABLE_AMOUNT },
    };
  }

  let note = '';
  let rawDiscount = 0;
  let eligibleCeiling = 0;
  const eligible = coupon ? lines.filter((l) => couponCoversService(coupon, l.service)) : [];

  if (eligible.length) {
    const eligibleBase = round2(eligible.reduce((t, l) => t + l.lineBase, 0));
    const eligibleAfterSD = round2(eligible.reduce((t, l) => t + l.lineTotal, 0));
    const hasServiceDiscount = eligible.some((l) => l.serviceDiscountApplied);

    if (!coupon.allowWithServiceDiscount && hasServiceDiscount) {
      // The two deals compete on the ELIGIBLE lines only — lines the coupon
      // can't touch were never part of the either/or and keep their discount.
      const couponOnBase = rawCouponDiscount(coupon, eligibleBase);
      if (round2(eligibleBase - couponOnBase) < eligibleAfterSD) {
        for (const line of eligible) {
          line.unitPrice = line.unitBasePrice;
          line.serviceDiscountApplied = false;
          line.serviceDiscountPercent = 0;
          line.lineServiceDiscountAmount = 0;
          line.lineTotal = line.lineBase;
        }
        rawDiscount = couponOnBase;
      } else {
        // A valid coupon beaten by the running offer is NOT consumed
        note = 'service_discount_better';
      }
    } else {
      rawDiscount = rawCouponDiscount(coupon, eligibleAfterSD);
    }
    // A coupon can zero out what it covers, never more. Without this a large
    // fixed-amount coupon on one cheap line would spill onto lines it does not
    // cover — a money leak, and it would drive those lines negative.
    eligibleCeiling = round2(eligible.reduce((t, l) => t + l.lineTotal, 0));
  }

  const basePrice = sum((l) => l.lineBase);
  const subtotalAfterServiceDiscount = sum((l) => l.lineTotal);
  const serviceDiscountAmount = round2(basePrice - subtotalAfterServiceDiscount);

  // Two independent caps:
  //   · eligibleCeiling — the coupon cannot discount goods it doesn't cover
  //   · the Stripe floor, which belongs to the CHARGE (the whole cart) rather
  //     than to the slice the coupon happens to cover
  const couponDiscountAmount = round2(
    Math.min(
      Math.max(0, rawDiscount),
      eligibleCeiling,
      Math.max(0, round2(subtotalAfterServiceDiscount - MIN_PAYABLE_AMOUNT))
    )
  );

  if (couponDiscountAmount > 0) {
    // Allocation runs in integer minor units so shares always sum exactly;
    // the factor keeps that true for zero-decimal currencies too.
    const factor = minorUnitFactor(currency);
    const shares = allocateByWeight(
      Math.round(couponDiscountAmount * factor),
      eligible.map((l) => Math.round(l.lineTotal * factor))
    );
    eligible.forEach((line, i) => {
      line.lineCouponDiscountAmount = round2(shares[i] / factor);
      line.lineTotal = round2(line.lineTotal - line.lineCouponDiscountAmount);
    });
  }

  const finalPrice = round2(subtotalAfterServiceDiscount - couponDiscountAmount);

  return {
    ok: true,
    // `service` is dropped: callers persist snapshots, not live documents
    items: lines.map(({ service, ...line }) => line),
    basePrice,
    serviceDiscountApplied: serviceDiscountAmount > 0,
    // Blended, for the order-level summary only — per-line truth lives in items[]
    serviceDiscountPercent:
      basePrice > 0 ? Math.round((serviceDiscountAmount / basePrice) * 100) : 0,
    serviceDiscountAmount,
    couponApplied: couponDiscountAmount > 0,
    couponDiscountAmount,
    couponAppliedTo: couponDiscountAmount > 0 ? eligible.map((l) => l.serviceId) : [],
    finalPrice,
    note,
    itemCount: lines.length,
    totalUnits: lines.reduce((t, l) => t + l.quantity, 0),
  };
}
