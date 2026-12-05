// The ONE place a request body is turned into cart lines.
//
// Two shapes reach the API and both must keep working:
//   legacy  { serviceId, answers: [...] }            — a single service
//   cart    { items: [{ serviceId, quantity, answers }] }
//
// routes/orders.js, routes/cart.js and routes/coupons.js all normalize through
// here, so the three can never drift on what counts as a valid cart.

import { normalizeCartLines } from './cart.js';

// Returns { ok: false, code, message, params? } or { ok: true, isMultiLine, lines }.
//
// `isMultiLine` — NOT the wire shape — is what the caller gates on. Both the
// cart checkout and the single-service order page send items[], so the shape
// says nothing about which flow the customer is in. The line COUNT does: a
// multi-line order is charged as ONE Stripe session, which is the entire
// reason every line in it must be payable. A single line is the
// single-service flow whichever shape it arrived in, and may be a
// quote/starts_from service priced by hand later.
export function normalizeOrderRequest(body) {
  const raw = body || {};

  if (Array.isArray(raw.items)) {
    const result = normalizeCartLines(raw.items);
    if (!result.ok) return result;
    return { ok: true, isMultiLine: result.lines.length > 1, lines: result.lines };
  }

  // Legacy body → a one-line cart of quantity 1, so everything downstream has
  // exactly one code path to handle.
  const result = normalizeCartLines([
    { serviceId: raw.serviceId, quantity: 1, answers: raw.answers },
  ]);
  if (!result.ok) {
    // The legacy path only ever fails here on a bad id; keep its original
    // message rather than leaking cart vocabulary into the single-service flow.
    return { ok: false, code: 'invalid_service_id', message: 'معرّف الخدمة غير صالح' };
  }
  return { ok: true, isMultiLine: false, lines: result.lines };
}
