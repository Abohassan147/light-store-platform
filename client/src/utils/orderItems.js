/* Mirrors server/lib/orderItems.js — the server is authoritative; this exists
   because the client receives raw order documents and needs the same
   "legacy order reads as one line" rule to render them.

   Keep the two in sync: any change here almost certainly belongs there too.

   Display strings go through the i18n singleton (not a hook — this is a plain
   module) so every consumer translates for free: admin pages run with Arabic
   active and keep their exact current strings, the /en storefront gets
   English. */

import i18n from '../i18n';

// Lines of an order. An order created before the cart existed has no items[],
// so it is synthesized into a single line of quantity 1 — that way every view
// renders both shapes through one code path, with no special case.
export function orderItems(order) {
  if (!order) return [];
  if (Array.isArray(order.items) && order.items.length) return order.items;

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

export const orderTotalUnits = (order) =>
  orderItems(order).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);

// "تصميم شعار ×2 + إعداد سيرفر" — a single-item order renders exactly its
// service title, so existing lists look unchanged.
export function orderItemsLabel(order, { max = 2 } = {}) {
  const items = orderItems(order);
  if (!items.length) return '';

  const shown = items.slice(0, max).map((item) => {
    const title = item.serviceSnapshot?.title || i18n.t('orders:items.fallbackTitle');
    const qty = Number(item.quantity) || 1;
    return qty > 1 ? `${title} ×${qty}` : title;
  });

  const rest = items.length - shown.length;
  return rest > 0
    ? `${shown.join(' + ')} ${i18n.t('orders:items.more', { count: rest })}`
    : shown.join(' + ');
}

// True when the order is a real multi-service cart — for the 🛒 badge
export const isCartOrder = (order) => orderItems(order).length > 1;
