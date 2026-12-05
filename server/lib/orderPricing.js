import { computeManualPricing, minPayable, round2 } from './pricing.js';

// Applies an admin-approved manual price to an order document IN MEMORY
// (the caller saves). All amounts are computed server-side via
// computeManualPricing — nothing from the browser is trusted beyond the
// raw inputs it validates. Returns { ok: true } or { ok, status, message }.
//
// Rules enforced here (single source of truth for the admin route AND tests):
//  - paid/refunded orders are never repriced — refunds are a separate flow
//  - the full pricing snapshot is replaced (manual price supersedes any
//    service discount) and pricingVersion is bumped so older Stripe
//    sessions can no longer mark the order paid
//  - an unpaid coupon reservation is released (its discount no longer
//    applies to the manually approved price); a PAID coupon is untouched
//  - the old checkout session reference is cleared — the caller is expected
//    to expire the remote session best-effort
// The admin always prices in the USD base; `fxRate` (USD → the order's
// snapshotted currency, from lib/fx.js getRate) converts the approved price
// into the customer's presentment currency. 1/null keeps everything USD.
export function applyManualPricing(
  order,
  {
    baseAmount,
    discountType = '',
    discountValue = 0,
    note = '',
    currency,
    fxRate = 1,
    setByAdmin = null,
    setByName = 'admin',
    now = new Date(),
  } = {}
) {
  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded' || order.paidAt) {
    return { ok: false, status: 400, message: 'لا يمكن تعديل سعر طلب مدفوع أو مسترد — استخدم مسار الاسترجاع' };
  }
  // A cancelled order is never re-priced silently — reviving it is an
  // explicit admin decision (change the status first, then price it)
  if (order.status === 'cancelled' || order.paymentStatus === 'cancelled') {
    return { ok: false, status: 400, message: 'لا يمكن تسعير طلب ملغي — غيّر حالة الطلب أولاً ثم اعتمد السعر' };
  }

  const result = computeManualPricing({ baseAmount, discountType, discountValue });
  if (!result.ok) return { ok: false, status: 400, message: result.message };

  // The order keeps its snapshotted presentment currency; the param only
  // fills a blank (legacy docs), then the schema default.
  let orderCurrency = order.currency || currency || 'usd';
  let rate = Number(fxRate);
  if (!Number.isFinite(rate) || rate <= 0) rate = orderCurrency === 'usd' ? 1 : null;
  // No usable rate, or a converted total under Stripe's minimum for that
  // currency → the approved price falls back to the USD base rather than
  // producing an uncheckoutable order. Safe: the order is unpaid, the
  // pricingVersion bump below invalidates any older session anyway.
  if (orderCurrency !== 'usd' && (rate == null || round2(result.finalPrice * rate) < minPayable(orderCurrency))) {
    orderCurrency = 'usd';
    rate = 1;
  }
  const toPresentment = (n) => round2(Number(n) * rate);

  const cleanNote = String(note ?? '').slice(0, 1000);
  order.priceHistory.push({
    setByAdmin,
    setByName: String(setByName || 'admin').slice(0, 200),
    previousAmount: order.amount || 0,
    newAmount: toPresentment(result.finalPrice),
    note: cleanNote,
    at: now,
  });
  order.pricing = {
    basePrice: toPresentment(result.basePrice),
    serviceDiscountApplied: false,
    serviceDiscountPercent: 0,
    serviceDiscountAmount: 0,
    couponDiscountAmount: 0,
    manualDiscountAmount: toPresentment(result.manualDiscountAmount),
    finalPrice: toPresentment(result.finalPrice),
  };
  if (order.coupon?.couponId && !order.coupon.usageCounted) {
    order.set('coupon', {
      couponId: null,
      code: '',
      type: '',
      value: 0,
      discountAmount: 0,
      usageCounted: false,
    });
  }
  order.amount = toPresentment(result.finalPrice);
  order.amountUsd = result.finalPrice;
  order.fxRate = rate;
  order.currency = orderCurrency;
  order.priceNote = cleanNote;
  order.pricingVersion = (order.pricingVersion ?? 1) + 1;
  order.stripeSessionId = '';
  order.stripePaymentIntentId = '';
  order.status = 'pending_payment';
  order.paymentProvider = 'stripe';
  order.paymentStatus = 'pending';
  // Price approved → the payment window opens NOW; the 24h auto-cancel clock
  // (lib/orderExpiry.js) counts from here, not from the order's creation
  order.pendingPaymentSince = new Date();
  order.paymentFailureReason = '';
  order.needsAdminReview = false;
  order.adminReviewReason = '';
  return { ok: true };
}
