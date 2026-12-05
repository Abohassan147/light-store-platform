/* ONE definition of "net paid revenue", shared by the in-memory loyalty-tier
   logic (lib/orderRoles.js) and every aggregation pipeline (routes/admin.js).

   Before this module the two paths disagreed: eligiblePaidStats() subtracted
   refunds and excluded fully-refunded orders, while GET /admin/stats summed
   raw `$amount` over paymentStatus:'paid' — so the dashboard's headline
   revenue counted money that had been given back.

   The JS helper and the aggregation expression below are deliberately kept
   side by side so a change to one is an obvious prompt to change the other;
   test/orderStats.test.js asserts they agree on the same fixtures. */

// Paid and not refunded — mirrors isPaidActive() in orderRoles.js. A fully
// refunded order (status 'refunded') is excluded entirely, whatever its
// refundedAmount says.
export const PAID_ACTIVE_MATCH = { paymentStatus: 'paid', status: { $ne: 'refunded' } };

/* Multi-currency normalization: `amount`, `refundedAmount` and every
   items[].pricing figure are in the order's PRESENTMENT currency; `amountUsd`
   and `fxRate` (base → presentment) snapshot the base-currency view at
   pricing time. All revenue/loyalty math below reports in the BASE currency:
   base amounts come from amountUsd when present (exact), otherwise `amount`
   (legacy orders — base by definition); presentment figures without a base
   twin (refunds, line totals) are divided by fxRate (1 when absent). */

// USD→presentment rate of this order, defaulting to 1 (legacy / base orders).
const FX_OR_1 = { $cond: [{ $gt: [{ $ifNull: ['$fxRate', 0] }, 0] }, '$fxRate', 1] };
const toBase = (expr) => ({ $divide: [expr, FX_OR_1] });

// Gross paid before partial refunds are deducted (shown next to the net
// figure so the difference is explainable rather than mysterious).
export const GROSS_AMOUNT_EXPR = { $ifNull: ['$amountUsd', { $ifNull: ['$amount', 0] }] };
export const REFUNDED_AMOUNT_EXPR = toBase({ $ifNull: ['$refundedAmount', 0] });

// gross - refund, clamped at 0, in the base currency — the aggregation form.
export const NET_AMOUNT_EXPR = {
  $max: [0, { $subtract: [GROSS_AMOUNT_EXPR, REFUNDED_AMOUNT_EXPR] }],
};

// Net revenue of ONE CART LINE, for per-service reporting after an $unwind of
// ORDER_ITEMS_EXPR (see lib/orderItems.js). A partial refund is recorded on
// the order, not on a line, so it is prorated by the line's share of the
// order total (the ratio is computed in presentment currency — it cancels
// out — while the line total itself is converted to base). With no refund the
// ratio is 1 and this is simply the base-currency lineTotal.
// Requires `amount`, `refundedAmount` and `fxRate` to be projected alongside
// the line.
export const NET_LINE_AMOUNT_EXPR = {
  $multiply: [
    toBase({ $ifNull: ['$item.pricing.lineTotal', 0] }),
    {
      $cond: [
        { $gt: [{ $ifNull: ['$amount', 0] }, 0] },
        {
          $divide: [
            { $max: [0, { $subtract: [{ $ifNull: ['$amount', 0] }, { $ifNull: ['$refundedAmount', 0] }] }] },
            '$amount',
          ],
        },
        0,
      ],
    },
  ],
};

// The same rule for a single in-memory order document.
export const netPaidAmount = (o) => {
  const fx = Number(o?.fxRate) > 0 ? Number(o.fxRate) : 1;
  const gross = Number.isFinite(Number(o?.amountUsd)) && o?.amountUsd != null
    ? Number(o.amountUsd)
    : Number(o?.amount) || 0;
  const refunded = (Number(o?.refundedAmount) || 0) / fx;
  return Math.max(0, gross - refunded);
};
