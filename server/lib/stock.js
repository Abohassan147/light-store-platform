import Order from '../models/Order.js';
import Service from '../models/Service.js';
import { orderItems } from './orderItems.js';

/* Stock logic. The pure half (availability, messages, the public shape) is
   I/O-free and unit-testable without Mongo — same philosophy as lib/pricing.js
   and lib/cart.js. The DB half below follows the ONE concurrency discipline
   this codebase uses everywhere (recordCouponUsage, cancelExpiredOrder, the
   lastOrderAt claim): a state transition is a single atomic updateOne with a
   guarding filter — never read-then-write, never a Mongo transaction.

   The stock model:
     stockQuantity  = unsold units
     stockReserved  = units held by unpaid orders (reservation window: 60min)
     available      = stockQuantity - stockReserved
   Reservation at order creation → committed (both counters drop) on verified
   payment, or released (reserved drops) on cancel/expiry/failure. A service
   with stockEnabled: false short-circuits to infinite stock and none of the
   reservation code runs for it — that is the backwards-compatibility rule. */

// How long an unpaid order may freeze units. Deliberately much shorter than
// the 24h payment window: the order stays payable after this — it just stops
// blocking other customers (commitOrderStock re-takes units at payment time).
export const STOCK_RESERVATION_MS = 60 * 60 * 1000;

// ---------- Pure functions ----------

// Units a customer could buy right now. Infinity when tracking is off.
export function availableStock(service) {
  if (service?.stockEnabled !== true) return Infinity;
  const quantity = Math.max(0, Number(service.stockQuantity) || 0);
  const reserved = Math.max(0, Number(service.stockReserved) || 0);
  return Math.max(0, quantity - reserved);
}

export function isInStock(service) {
  return availableStock(service) > 0;
}

// The storefront's single buy/no-buy verdict: the admin's manual `available`
// switch AND the stock both have to say yes. Selling out never touches
// `available` — restocking alone brings the service back.
export function isPurchasable(service) {
  return service?.available === true && isInStock(service);
}

// { code, message, params } when the requested quantity can't be served,
// null when it can. Mirrors quantityIssueInfo in lib/cart.js: the caller
// loads the service, this answers for one line. The messages are unchanged —
// code/params are additive, for client-side translation.
export function stockIssueInfo(service, quantity = 1) {
  if (service?.stockEnabled !== true) return null;
  const remaining = availableStock(service);
  if (remaining <= 0) {
    return {
      code: 'out_of_stock',
      message: `نفدت كمية خدمة «${service.title || ''}» حالياً — ستتوفر مجدداً قريباً`,
      params: { title: service.title || '' },
    };
  }
  if (quantity > remaining) {
    return {
      code: 'insufficient_stock',
      message: `المتبقي من خدمة «${service.title || ''}» ${remaining} فقط — قلّل الكمية`,
      params: { title: service.title || '', remaining },
    };
  }
  return null;
}

// Legacy string shape: Arabic message, '' when the quantity can be served.
export function stockIssue(service, quantity = 1) {
  return stockIssueInfo(service, quantity)?.message ?? '';
}

// Customer-safe stock shape for the public API. The exact number leaks ONLY
// when it is below the service's lowStockThreshold ("متبقي 3 فقط" urgency);
// above it remaining is null and the raw counters never leave the server.
export function publicStock(service) {
  if (service?.stockEnabled !== true) {
    return { enabled: false, inStock: true, lowStock: false, remaining: null };
  }
  const remaining = availableStock(service);
  const threshold = Math.max(0, Number(service.lowStockThreshold) || 0);
  const lowStock = remaining > 0 && remaining < threshold;
  return {
    enabled: true,
    inStock: remaining > 0,
    lowStock,
    remaining: remaining < threshold ? remaining : null,
  };
}

// ---------- Atomic DB transitions ----------

// Reserves units for every stock-enabled line of a cart, in the order given.
// Each line is one atomic conditional $inc — the $expr guard re-checks
// quantity-minus-reserved INSIDE the update, so two carts racing for the last
// unit can never both win. On any failure the lines already taken are
// compensated in reverse and an Arabic message comes back (the same
// rollback-on-failure shape as releaseClaim in routes/orders.js).
// Returns { ok: true, lines } where lines only contains what was actually
// reserved (empty when no line tracks stock — the order then carries no
// reservation at all).
export async function reserveStock(cartLines) {
  const reserved = [];
  for (const line of cartLines) {
    const service = line.service;
    if (service?.stockEnabled !== true) continue;
    const res = await Service.updateOne(
      {
        _id: service._id,
        stockEnabled: true,
        $expr: {
          $gte: [{ $subtract: ['$stockQuantity', '$stockReserved'] }, line.quantity],
        },
      },
      { $inc: { stockReserved: line.quantity } }
    );
    if (res.modifiedCount !== 1) {
      await releaseReservedLines(reserved);
      return {
        ok: false,
        code: 'stock_reservation_failed',
        message: `نفدت كمية خدمة «${service.title || ''}» قبل إتمام طلبك — حدّث الصفحة وحاول مجدداً`,
        params: { title: service.title || '' },
        lines: [],
      };
    }
    reserved.push({ service: service._id, quantity: line.quantity });
  }
  return { ok: true, lines: reserved };
}

// Compensation for reservations that never became an order (Order.create or
// the reserve loop itself failed): hands each line's units straight back.
// Only for lines NOT yet attached to an order document — everything after
// that must go through releaseOrderStock and its atomic claim.
export async function releaseReservedLines(lines) {
  for (const line of lines || []) {
    await Service.updateOne(
      { _id: line.service, stockReserved: { $gte: line.quantity } },
      { $inc: { stockReserved: -line.quantity } }
    ).catch(() => {});
  }
}

// Frees an order's still-held reservation. The atomic claim happens on the
// ORDER document first (exactly the recordCouponUsage pattern): whoever flips
// released wins, everyone else gets false and never touches the counters —
// so the webhook, the admin cancel, the expiry sweeper and a crashed retry
// can all call this and the units still come back exactly once.
export async function releaseOrderStock(order) {
  const lines = order?.stockReservation?.lines || [];
  if (!lines.length) return false;
  const claim = await Order.updateOne(
    {
      _id: order._id,
      'stockReservation.released': false,
      'stockReservation.committed': false,
    },
    { $set: { 'stockReservation.released': true, 'stockReservation.releasedAt': new Date() } }
  );
  if (claim.modifiedCount !== 1) return false;
  for (const line of lines) {
    // $gte guard: reserved can never be driven below zero even if a
    // reconcile script trimmed it in between
    await Service.updateOne(
      { _id: line.service, stockReserved: { $gte: line.quantity } },
      { $inc: { stockReserved: -line.quantity } }
    );
  }
  return true;
}

// Converts an order's reservation into a sale after a VERIFIED payment.
// Two paths, both claimed atomically on the order document:
//   1) reservation still held → committed=true, then each line moves
//      quantity AND reserved down together (the hold becomes the sale);
//   2) reservation already expired/released while the customer sat in
//      Stripe checkout → committed=true via a second claim, then each line
//      re-takes fresh units if any remain.
// A line whose units are genuinely gone (someone else bought them during the
// gap) is returned in oversoldLines — the CALLER flags the order for admin
// review; this function never throws for that and the webhook never fails.
// Returns { committed, oversoldLines }.
export async function commitOrderStock(order) {
  const lines = order?.stockReservation?.lines || [];
  if (!lines.length) return { committed: false, oversoldLines: [] };

  const stamp = { 'stockReservation.committed': true, 'stockReservation.committedAt': new Date() };

  const held = await Order.updateOne(
    {
      _id: order._id,
      'stockReservation.released': false,
      'stockReservation.committed': false,
    },
    { $set: stamp }
  );
  if (held.modifiedCount === 1) {
    const oversoldLines = [];
    for (const line of lines) {
      const res = await Service.updateOne(
        { _id: line.service, stockEnabled: true, stockReserved: { $gte: line.quantity } },
        { $inc: { stockQuantity: -line.quantity, stockReserved: -line.quantity } }
      );
      if (res.modifiedCount !== 1) {
        // Drifted state (reserved trimmed / tracking toggled) — fall back to
        // taking fresh units before declaring the line oversold
        if (!(await takeFreshUnits(line))) oversoldLines.push(line);
      }
    }
    return { committed: true, oversoldLines };
  }

  // Reservation was released (expired) before payment landed — re-take
  const reclaimed = await Order.updateOne(
    {
      _id: order._id,
      'stockReservation.released': true,
      'stockReservation.committed': false,
    },
    { $set: stamp }
  );
  if (reclaimed.modifiedCount !== 1) {
    // Already committed by an earlier delivery — idempotent no-op
    return { committed: false, oversoldLines: [] };
  }
  const oversoldLines = [];
  for (const line of lines) {
    if (!(await takeFreshUnits(line))) oversoldLines.push(line);
  }
  return { committed: true, oversoldLines };
}

// One line's fresh take: succeeds when units remain, and treats a service
// that no longer tracks stock as trivially satisfied (nothing to decrement).
async function takeFreshUnits(line) {
  const res = await Service.updateOne(
    { _id: line.service, stockEnabled: true, stockQuantity: { $gte: line.quantity } },
    { $inc: { stockQuantity: -line.quantity } }
  );
  if (res.modifiedCount === 1) return true;
  const service = await Service.findById(line.service).select('stockEnabled');
  return service?.stockEnabled !== true;
}

// Increments every line's soldCount exactly once per paid order. Separate
// from the stock commit on purpose: sales are counted for ALL services,
// including ones that never enabled stock tracking. soldCounted on the order
// is the atomic idempotency lock (recordCouponUsage discipline).
export async function recordSoldCount(order) {
  const claim = await Order.updateOne(
    { _id: order._id, soldCounted: { $ne: true } },
    { $set: { soldCounted: true } }
  );
  if (claim.modifiedCount !== 1) return false;
  for (const item of orderItems(order)) {
    const quantity = Math.max(1, Number(item.quantity) || 1);
    if (!item.service) continue;
    await Service.updateOne({ _id: item.service }, { $inc: { soldCount: quantity } }).catch(
      () => {}
    );
  }
  return true;
}
