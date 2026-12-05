/* ONE definition of "the lines of an order", for the two contexts that need
   it: in-memory documents and aggregation pipelines.

   Orders created before the cart existed have no items[] — they carry a single
   top-level service/serviceSnapshot/answers and one `amount`. Rather than
   branching on that at every call site, both forms below SYNTHESIZE the
   one-line view, so a legacy order and a single-item cart order read
   identically and no view needs a special case.

   Deliberately not a Mongoose virtual: enabling toJSON:{virtuals} on the Order
   schema would change the shape of every order payload the API has ever
   returned (it also injects `id`).

   The JS helper and the aggregation expression are kept side by side so a
   change to one is an obvious prompt to change the other; test/orderItems.test.js
   asserts they agree on the same fixtures. Same discipline as lib/orderStats.js. */

// Lines of an order, oldest orders included. Never returns an empty array for
// a valid order — a legacy order is one line of quantity 1.
export function orderItems(order) {
  if (!order) return [];
  const items = order.items;
  if (Array.isArray(items) && items.length) return items;

  const base = Number(order.pricing?.basePrice) || Number(order.amount) || 0;
  const total = Number(order.pricing?.finalPrice) || Number(order.amount) || 0;
  return [
    {
      service: order.service,
      serviceSnapshot: order.serviceSnapshot || {},
      quantity: 1,
      answers: order.answers || [],
      pricing: {
        unitBasePrice: base,
        unitPrice: total,
        serviceDiscountApplied: !!order.pricing?.serviceDiscountApplied,
        serviceDiscountPercent: Number(order.pricing?.serviceDiscountPercent) || 0,
        lineBase: base,
        lineServiceDiscountAmount: Number(order.pricing?.serviceDiscountAmount) || 0,
        lineCouponDiscountAmount: Number(order.pricing?.couponDiscountAmount) || 0,
        lineTotal: total,
      },
    },
  ];
}

// Falls back when the field is missing OR zero, matching the JS helper's `||`.
// $ifNull alone is wrong here: the Order schema DEFAULTS pricing.basePrice and
// pricing.finalPrice to 0, so a quote-flow or pre-pricing order has a present
// zero rather than a null, and $ifNull would report it as free.
const orZero = (field) => ({
  $let: {
    vars: { v: { $ifNull: [field, 0] } },
    in: { $cond: [{ $gt: ['$$v', 0] }, '$$v', { $ifNull: ['$amount', 0] }] },
  },
});

// The aggregation twin — same rule, evaluated by MongoDB. Use it as the input
// to an $unwind when a pipeline needs per-service figures across cart lines.
export const ORDER_ITEMS_EXPR = {
  $cond: [
    { $gt: [{ $size: { $ifNull: ['$items', []] } }, 0] },
    '$items',
    [
      {
        service: '$service',
        serviceSnapshot: { $ifNull: ['$serviceSnapshot', {}] },
        quantity: 1,
        pricing: {
          lineBase: orZero('$pricing.basePrice'),
          lineTotal: orZero('$pricing.finalPrice'),
        },
      },
    ],
  ],
};

// Σ quantity across the lines
export const orderTotalUnits = (order) =>
  orderItems(order).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);

/* Human label for an order: "تصميم شعار ×2 + إعداد سيرفر".
   Used by the Discord logs, the admin list and the customer's order list, so
   they all describe a cart the same way. A single-item order renders exactly
   its service title — byte-identical to what those views showed before. */
export function orderItemsLabel(order, { max = 2 } = {}) {
  const items = orderItems(order);
  if (!items.length) return '';

  const shown = items.slice(0, max).map((item) => {
    const title = item.serviceSnapshot?.title || 'خدمة';
    const qty = Number(item.quantity) || 1;
    return qty > 1 ? `${title} ×${qty}` : title;
  });

  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(' + ')} +${rest} أخرى` : shown.join(' + ');
}
