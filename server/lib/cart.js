// Cart shape + quantity sanity. Pure and I/O-free (same philosophy as
// lib/pricing.js) so it is unit-testable without Mongo, and cheap enough to
// run as step ONE of every cart-shaped endpoint — before any DB access, so an
// absurd request is refused without costing a query.
//
// This is the layer that stops "quantity: 1e9", "quantity: -1", "quantity:
// 1.5" and a 500-line cart. The per-service min/max limits are a separate,
// later check (they need the loaded Service documents).

import mongoose from 'mongoose';
import { CART_MAX_LINES, CART_MAX_QTY_PER_LINE, CART_MAX_TOTAL_UNITS } from './cartLimits.js';

// `code` is the stable machine-readable twin of the Arabic `message` (the
// client translates known codes and falls back to the message); `params`
// carries the dynamic bits for interpolation.
const fail = (code, message, params) => ({ ok: false, code, message, ...(params ? { params } : {}) });

// Returns { ok: false, code, message, params? } (Arabic) or { ok: true, lines }
// where every line is { serviceId: String, quantity: Integer, answers: Array }.
export function normalizeCartLines(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return fail('cart_empty', 'سلتك فارغة — أضف خدمة واحدة على الأقل');
  }
  if (rawItems.length > CART_MAX_LINES) {
    return fail(
      'cart_too_many_lines',
      `لا يمكن طلب أكثر من ${CART_MAX_LINES} خدمات مختلفة في طلب واحد`,
      { max: CART_MAX_LINES }
    );
  }

  const lines = [];
  const seen = new Set();
  let totalUnits = 0;

  for (const raw of rawItems) {
    const serviceId = String(raw?.serviceId || '');
    if (!mongoose.isValidObjectId(serviceId)) {
      return fail('invalid_service_id', 'معرّف الخدمة غير صالح');
    }
    // Merging silently would change what the customer confirmed on screen;
    // the client already merges on add, so a duplicate here is a real problem.
    if (seen.has(serviceId)) {
      return fail(
        'cart_duplicate_service',
        'هذه الخدمة مكررة في سلتك — عدّل الكمية بدلاً من إضافتها مرتين'
      );
    }
    seen.add(serviceId);

    // Absent/null means "one", same as omitting the field. Anything present is
    // accepted only as a number or a numeric string ('2' from an older client)
    // — coercing true/[]/{} through Number() would quietly turn junk into a
    // valid quantity. Then one predicate rejects 1.5, -1, 0, NaN, Infinity, 1e9.
    const rawQuantity = raw?.quantity ?? 1;
    const quantity =
      typeof rawQuantity === 'number' || typeof rawQuantity === 'string'
        ? Number(rawQuantity)
        : NaN;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > CART_MAX_QTY_PER_LINE) {
      return fail(
        'quantity_invalid',
        `الكمية يجب أن تكون رقماً صحيحاً بين 1 و ${CART_MAX_QTY_PER_LINE}`,
        { min: 1, max: CART_MAX_QTY_PER_LINE }
      );
    }

    totalUnits += quantity;
    if (totalUnits > CART_MAX_TOTAL_UNITS) {
      return fail(
        'cart_total_units_exceeded',
        `إجمالي القطع في السلة لا يمكن أن يتجاوز ${CART_MAX_TOTAL_UNITS}`,
        { max: CART_MAX_TOTAL_UNITS }
      );
    }

    lines.push({
      serviceId,
      quantity,
      answers: Array.isArray(raw?.answers) ? raw.answers : [],
    });
  }

  return { ok: true, lines };
}

// Clamps a line's quantity against the SERVICE's own configuration (loaded by
// the caller). Returns { code, message, params } or null when the quantity is
// allowed. The messages are byte-identical to what quantityIssue always
// returned — the code/params are additive, for client-side translation.
export function quantityIssueInfo(service, quantity) {
  if (service?.allowQuantity !== true) {
    if (quantity === 1) return null;
    return {
      code: 'quantity_not_allowed',
      message: `خدمة «${service?.title || ''}» لا تدعم تعدد الكمية`,
      params: { title: service?.title || '' },
    };
  }
  const min = Math.max(1, Number(service.minQuantity) || 1);
  const max = Math.max(min, Number(service.maxQuantity) || 1);
  if (quantity < min || quantity > max) {
    return {
      code: 'quantity_out_of_range',
      message: `الكمية المسموحة لخدمة «${service.title}» بين ${min} و ${max}`,
      params: { title: service.title, min, max },
    };
  }
  return null;
}

// Legacy string shape: Arabic message or null when the quantity is allowed.
export function quantityIssue(service, quantity) {
  return quantityIssueInfo(service, quantity)?.message ?? null;
}
