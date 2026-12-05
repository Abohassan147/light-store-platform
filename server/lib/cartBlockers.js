// Cart-preview blocker/removed-entry builders — extracted from routes/cart.js
// so their shape contract is unit-testable without Mongo.
//
// Every blocker: { type, code, message, params? }
//   type    — the CATEGORY the route always emitted (was the old `code` field:
//             invalid_cart | removed_items | quantity | empty | cart_total,
//             abuse gates keep their own code as the type)
//   code    — the stable translation code (client errors catalog)
//   message — the unchanged Arabic text, kept as the backward-compatible
//             fallback for old clients/caches
//   params  — safe interpolation values only (titles, numbers)
//
// Deciding WHETHER something blocks stays in the route/libs — nothing here
// changes business rules, only how a decision is described.

import { quantityIssueInfo } from './cart.js';
import { stockIssueInfo } from './stock.js';

export const blocker = (type, { code, message, params } = {}) => ({
  type,
  code,
  message,
  ...(params ? { params } : {}),
});

// One priced line's problem: quantity bounds first, then stock — the same
// order the route has always checked. null when the line is clean.
export function lineIssueInfo(service, quantity) {
  return quantityIssueInfo(service, quantity) || stockIssueInfo(service, quantity) || null;
}

// removed[] entries — a line the customer can no longer buy. The Arabic
// reasons are byte-identical to what the preview has always sent; code/params
// are additive for client-side translation.
export const removedEntry = {
  gone: (serviceId) => ({
    serviceId,
    title: '',
    reason: 'لم تعد هذه الخدمة موجودة',
    code: 'cart_service_gone',
  }),
  unavailable: (service) => ({
    serviceId: String(service._id),
    title: service.title,
    reason: `خدمة «${service.title}» غير متاحة حالياً`,
    code: 'cart_removed_unavailable',
    params: { title: service.title },
  }),
  notPayable: (service) => ({
    serviceId: String(service._id),
    title: service.title,
    reason: `خدمة «${service.title}» تُطلب بشكل منفصل (تسعير حسب الطلب)`,
    code: 'cart_removed_not_payable',
    params: { title: service.title },
  }),
};

export const REMOVED_ITEMS_BLOCKER = () =>
  blocker('removed_items', {
    code: 'cart_items_removed',
    message: 'أُزيلت خدمات لم تعد متاحة من سلتك — راجع السلة قبل المتابعة',
  });

export const EMPTY_CART_BLOCKER = () =>
  blocker('empty', {
    code: 'cart_empty',
    message: 'سلتك فارغة — أضف خدمة واحدة على الأقل',
  });
