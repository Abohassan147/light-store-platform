import Order from '../models/Order.js';
import User from '../models/User.js';
import { stripe, stripeEnabled } from './stripe.js';
import { syncPendingRole } from './orderRoles.js';
import { releaseOrderStock } from './stock.js';
import { logPaymentEvent, logError } from './discordLog.js';

// Auto-cancel for orders that sit unpaid past the payment window.
//
// Stripe's own checkout sessions already expire ~24h after creation and the
// checkout.session.expired webhook cancels the order then — this sweeper is
// the BACKSTOP for everything that path misses: a webhook delivery that never
// arrived, an order whose customer never opened checkout again after a
// re-price, or any order left pending for another reason. Everything here is
// fail-safe: one bad order never stops the sweep, and a sweep failure never
// affects the API.

export const PAYMENT_EXPIRY_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const FIRST_SWEEP_DELAY_MS = 60 * 1000; // let the Discord bot connect first

// When the 24h clock started: the moment payment became possible.
// pendingPaymentSince is stamped on creation/price-approval/retry; orders from
// before that field existed fall back to their last price approval, then to
// creation time.
export function paymentWindowStart(order) {
  if (order.pendingPaymentSince) return new Date(order.pendingPaymentSince);
  const lastPriceAt = (order.priceHistory || [])
    .map((h) => (h?.at ? new Date(h.at) : null))
    .filter((d) => d && !Number.isNaN(d.getTime()))
    .sort((a, b) => b - a)[0];
  return lastPriceAt || new Date(order.createdAt);
}

export function isPaymentExpired(order, now = new Date(), windowMs = PAYMENT_EXPIRY_MS) {
  return now - paymentWindowStart(order) >= windowMs;
}

async function cancelExpiredOrder(order) {
  // Atomic claim: the filter re-checks the still-pending state, so a payment
  // webhook racing this sweep wins — a paid order is never cancelled here.
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, status: 'pending_payment', paymentStatus: 'pending' },
    {
      $set: {
        status: 'cancelled',
        paymentStatus: 'cancelled',
        paymentFailureReason: 'Not paid within 24 hours — cancelled automatically',
      },
    },
    { new: true }
  );
  if (!claimed) return false;

  // The cancelled order's held units go back on sale (idempotent — the
  // reservation sweeper below may have released them already)
  try {
    await releaseOrderStock(claimed);
  } catch {
    // Reconcile script / next release call covers it
  }

  // Close the checkout session so the stale payment link dies with the order
  if (stripeEnabled && claimed.stripeSessionId) {
    try {
      await stripe.checkout.sessions.expire(claimed.stripeSessionId);
    } catch {
      // Already expired/completed — the webhook's cancelled-order guard covers the rest
    }
  }

  logPaymentEvent(claimed, '⌛ مرّت 24 ساعة دون دفع — أُلغي الطلب تلقائياً').catch(() => {});

  // Pending Order role goes away unless another order still awaits payment
  try {
    const customer = await User.findById(claimed.user).select('discordId');
    await syncPendingRole(customer, {
      excludeOrderId: claimed._id,
      trigger: 'تلقائي (إلغاء بعد 24 ساعة دون دفع)',
      order: claimed,
    });
  } catch {
    // Role cleanup is best effort — the admin re-sync action can finish it
  }
  return true;
}

export async function sweepExpiredOrders(now = new Date()) {
  // Self-heal for orders cancelled BEFORE this feature existed: their payment
  // column still said "بانتظار الدفع" and their customer may still carry the
  // Pending Order role. Close the payment state and re-sync those customers.
  try {
    const legacy = await Order.find({
      status: { $in: ['cancelled', 'refunded'] },
      paymentStatus: 'pending',
    }).select('user orderNumber');
    if (legacy.length) {
      await Order.updateMany(
        { _id: { $in: legacy.map((o) => o._id) } },
        { $set: { paymentStatus: 'cancelled' } }
      );
      const userIds = [...new Set(legacy.map((o) => String(o.user)))];
      for (const userId of userIds) {
        const customer = await User.findById(userId).select('discordId').catch(() => null);
        if (customer) {
          await syncPendingRole(customer, {
            trigger: 'تلقائي (تصحيح طلب ملغي قديم)',
          });
        }
      }
    }
  } catch (err) {
    logError({ module: 'lib/orderExpiry.js', operation: 'heal legacy cancelled orders', err }).catch(() => {});
  }

  // needsAdminReview orders are deliberately left alone: something about
  // their payment already demands a human decision.
  const candidates = await Order.find({
    status: 'pending_payment',
    paymentStatus: 'pending',
    needsAdminReview: { $ne: true },
  }).select(
    'user orderNumber amount currency serviceSnapshot itemCount stripeSessionId pendingPaymentSince priceHistory createdAt status paymentStatus'
  );

  let cancelled = 0;
  for (const order of candidates) {
    if (!isPaymentExpired(order, now)) continue;
    try {
      if (await cancelExpiredOrder(order)) cancelled += 1;
    } catch (err) {
      logError({
        module: 'lib/orderExpiry.js',
        operation: 'auto-cancel expired order',
        err,
        ref: order.orderNumber,
      }).catch(() => {});
    }
  }
  if (cancelled) console.log(`[order-expiry] auto-cancelled ${cancelled} unpaid order(s)`);
  return cancelled;
}

// Frees stock reservations whose 60-minute window has passed on orders that
// are still neither released nor committed. The order itself stays exactly as
// it is — still payable within its 24h window — it just stops freezing units
// for other customers (a later payment re-takes what remains; lib/stock.js
// commitOrderStock). The partial index on stockReservation.expiresAt makes
// this query cheap: only live reservations are in it at all.
export async function sweepExpiredReservations(now = new Date()) {
  const candidates = await Order.find({
    'stockReservation.expiresAt': { $ne: null, $lte: now },
    'stockReservation.released': false,
    'stockReservation.committed': false,
  }).select('orderNumber stockReservation');

  let released = 0;
  for (const order of candidates) {
    try {
      if (await releaseOrderStock(order)) released += 1;
    } catch (err) {
      logError({
        module: 'lib/orderExpiry.js',
        operation: 'release expired stock reservation',
        err,
        ref: order.orderNumber,
      }).catch(() => {});
    }
  }
  if (released) console.log(`[order-expiry] released ${released} expired stock reservation(s)`);
  return released;
}

export function startOrderExpirySweeper() {
  const sweep = () => {
    sweepExpiredOrders().catch((err) => console.warn('[order-expiry] sweep failed:', err.message));
    sweepExpiredReservations().catch((err) =>
      console.warn('[order-expiry] reservation sweep failed:', err.message)
    );
  };
  setTimeout(sweep, FIRST_SWEEP_DELAY_MS).unref?.();
  const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref?.();
  return timer;
}
