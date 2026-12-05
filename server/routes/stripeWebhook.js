import Order from '../models/Order.js';
import User from '../models/User.js';
import { stripe, stripeEnabled } from '../lib/stripe.js';
import { recordCouponUsage } from '../lib/coupons.js';
import { commitOrderStock, recordSoldCount, releaseOrderStock } from '../lib/stock.js';
import { verifyPaidSession } from '../lib/pricing.js';
import { onOrderPaid } from '../lib/orderTickets.js';
import { syncPendingRole } from '../lib/orderRoles.js';
import {
  logPaymentSuccess,
  logPaymentMismatch,
  logPaymentEvent,
  logError,
} from '../lib/discordLog.js';
import { recordSecurityEvent } from '../lib/securityEvents.js';

// Payment truth lives here: orders are only ever marked paid by a
// signature-verified Stripe webhook, never by the frontend success page.
// Mounted with express.raw() BEFORE express.json() — see server.js.

// Diagnostic logging: event type/id, session id, order number, result.
// Never logs secrets or full customer payment data.
const wlog = (...args) => console.log('[stripe-webhook]', ...args);

function stampEvent(order, event) {
  order.stripeLastEventId = event.id;
  order.stripeLastEventType = event.type;
  order.stripeLastEventAt = new Date();
}

export default async function stripeWebhook(req, res) {
  if (!stripeEnabled || !process.env.STRIPE_WEBHOOK_SECRET) {
    wlog('rejected: Stripe webhook is not configured (STRIPE_ENABLED/STRIPE_WEBHOOK_SECRET)');
    return res.status(503).json({ message: 'Stripe webhook is not configured' });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    // Most common cause: STRIPE_WEBHOOK_SECRET does not match the whsec_ of
    // the source sending events (stripe listen prints its own secret)
    wlog('signature verification FAILED:', err.message);
    // Rejected attempt → persisted SecurityEvent + Discord security channel.
    // Never the signature itself, never headers, never the body.
    recordSecurityEvent({
      type: 'stripe_signature_invalid',
      severity: 'high',
      ip: req.ip || '',
      route: 'POST /api/payments/stripe/webhook',
      requestId: req.requestId,
      description:
        'طلب Stripe Webhook بتوقيع غير صالح — رُفض (السبب الشائع: whsec_ غير مطابق للمصدر)',
    }).catch(() => {});
    return res.status(400).json({ message: 'Invalid signature' });
  }

  // A session that is no longer the order's CURRENT session (admin re-priced
  // the order or the customer opened a newer one) must never flip the order's
  // state — its expiry/failure describes an abandoned checkout, not this order.
  const isStaleSession = (order, session) =>
    (order.stripeSessionId && session.id && session.id !== order.stripeSessionId) ||
    (session.metadata?.pricingVersion != null &&
      String(session.metadata.pricingVersion) !== String(order.pricingVersion ?? 1));

  const findOrderBySession = async (session) => {
    let order = session.id ? await Order.findOne({ stripeSessionId: session.id }) : null;
    if (!order && session.metadata?.orderId) {
      order = await Order.findById(session.metadata.orderId).catch(() => null);
    }
    if (!order && session.metadata?.orderNumber) {
      order = await Order.findOne({ orderNumber: session.metadata.orderNumber });
    }
    return order;
  };

  const markPaid = async (order, session, source) => {
    if (order.paymentStatus === 'paid') {
      wlog(event.type, event.id, '→', order.orderNumber, 'already paid — idempotent skip');
      // Self-heal: if an earlier delivery crashed between marking the order
      // paid and counting the coupon, count it now (no-op when already counted)
      await recordCouponUsage(order).catch((err) =>
        wlog('coupon usage recording failed for', order.orderNumber, ':', err.message)
      );
      // Nothing changed: Stripe redelivers events as a matter of course, and
      // "we ignored a duplicate" is not a payment event. The wlog line above
      // already records it for diagnostics.
      return;
    }
    // A payment landing on a cancelled/refunded order must never resurrect
    // it: the admin (or the 24h auto-cancel) already closed this order, so
    // the money is flagged for manual review/refund instead — exactly like
    // an amount mismatch. Cancelling expires the open session, so this only
    // happens on a genuine race (customer paid in the same moment).
    if (['cancelled', 'refunded'].includes(order.status)) {
      const alreadyFlagged = order.needsAdminReview === true;
      order.needsAdminReview = true;
      order.adminReviewReason =
        `Payment received for a ${order.status} order — manual review/refund required`.slice(0, 500);
      stampEvent(order, event);
      await order.save({ validateModifiedOnly: true });
      wlog(event.type, event.id, '→', order.orderNumber, `NOT marked paid — order is ${order.status}`);
      if (!alreadyFlagged) {
        logPaymentEvent(
          order,
          '⚠️ وصل دفع لطلب ملغي/مسترجَع — لم يُفعَّل الطلب، مطلوب مراجعة/استرجاع يدوي من لوحة Stripe'
        ).catch(() => {});
      }
      // A dead order must not keep freezing units — idempotent no-op when
      // the cancel path already released them
      await releaseOrderStock(order).catch((err) =>
        wlog('stock release failed for', order.orderNumber, ':', err.message)
      );
      return;
    }
    // Defensive gate: the verified-signature event must also CHARGE THE
    // RIGHT THING — the order's snapshotted amount, in the order's currency,
    // for the order's current pricing version. A session created before an
    // admin re-priced the order (stale pricingVersion) or any amount/currency
    // mismatch is never marked paid: it is flagged for manual admin review
    // instead. No coupon usage, no Discord role, no delivery.
    const verdict = verifyPaidSession(order, session);
    if (!verdict.ok) {
      // Alert only on the FIRST flagging — redeliveries of the same bad
      // event must not spam the payment log
      const alreadyFlagged = order.needsAdminReview === true;
      order.needsAdminReview = true;
      order.adminReviewReason = `Stripe payment did not match the order (${verdict.reason}) — manual review required`.slice(0, 500);
      stampEvent(order, event);
      await order.save({ validateModifiedOnly: true });
      wlog(event.type, event.id, '→', order.orderNumber, 'NOT marked paid —', verdict.reason);
      if (!alreadyFlagged) {
        logPaymentMismatch(order, session, verdict.reason).catch(() => {});
      }
      return;
    }
    order.paymentStatus = 'paid';
    order.status = 'paid';
    order.stripePaymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : session.payment_intent?.id || order.stripePaymentIntentId || '';
    order.paidAt = new Date();
    order.paymentFailureReason = '';
    stampEvent(order, event);
    // validateModifiedOnly: orders created before the policy-acceptance
    // feature must still be able to complete/cancel payment
    await order.save({ validateModifiedOnly: true });
    wlog(event.type, event.id, '→', order.orderNumber, `marked PAID (${source})`);
    // Coupon usage is counted ONLY here — after a verified payment.
    // recordCouponUsage is atomic on the order, so duplicate/racing webhook
    // deliveries can never increment the coupon counter twice.
    try {
      const counted = await recordCouponUsage(order);
      if (counted) {
        wlog(event.type, event.id, '→', order.orderNumber,
          `coupon ${order.coupon.code} usage recorded`);
      }
    } catch (err) {
      // Never fail the webhook over usage accounting — payment truth already saved
      wlog('coupon usage recording failed for', order.orderNumber, ':', err.message);
    }
    // Stock: the reservation becomes a sale (or is re-taken if it expired
    // while the customer sat in checkout). Oversell — the units are genuinely
    // gone — NEVER fails the webhook: the order is flagged for admin review.
    try {
      const stock = await commitOrderStock(order);
      if (stock.oversoldLines.length) {
        await Order.updateOne(
          { _id: order._id },
          {
            $set: {
              needsAdminReview: true,
              adminReviewReason:
                'Paid after the stock reservation expired and the remaining units were sold — resolve stock manually'.slice(0, 500),
            },
          }
        );
        logPaymentEvent(
          order,
          '⚠️ دُفع الطلب بعد انتهاء حجز المخزون ونفاد الكمية — مطلوب مراجعة إدارية للمخزون'
        ).catch(() => {});
      }
    } catch (err) {
      wlog('stock commit failed for', order.orderNumber, ':', err.message);
    }
    // Sales counter — independent of stock tracking, atomic on the order
    try {
      await recordSoldCount(order);
    } catch (err) {
      wlog('sold-count recording failed for', order.orderNumber, ':', err.message);
    }
    // Payment-log success embed — sent only on this first (state-changing)
    // delivery; duplicates hit the already-paid branch above
    logPaymentSuccess(order).catch(() => {});
    // Discord follow-up (ticket update + role grant) runs after the order is
    // saved as paid. Fire-and-forget: Stripe must get its 200 immediately and
    // a Discord failure must never fail the webhook. Idempotent inside.
    onOrderPaid(order._id).catch((err) =>
      wlog('discord onOrderPaid failed for', order.orderNumber, ':', err.message)
    );
  };

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const order = await findOrderBySession(session);
        if (!order) {
          wlog(event.type, event.id, 'session', session.id, '→ NO matching order');
          break;
        }
        // For async methods the session completes before the money moves;
        // checkout.session.async_payment_succeeded confirms it later
        if (session.payment_status === 'paid') {
          await markPaid(order, session, 'session.payment_status=paid');
        } else {
          stampEvent(order, event);
          await order.save({ validateModifiedOnly: true });
          wlog(
            event.type, event.id, '→', order.orderNumber,
            `completed but payment_status=${session.payment_status} — waiting for async confirmation`
          );
        }
        break;
      }

      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        const order = await findOrderBySession(session);
        if (!order) {
          wlog(event.type, event.id, 'session', session.id, '→ NO matching order');
          break;
        }
        await markPaid(order, session, 'async_payment_succeeded');
        break;
      }

      case 'checkout.session.expired': {
        const session = event.data.object;
        const order = await findOrderBySession(session);
        if (!order) {
          wlog(event.type, event.id, 'session', session.id, '→ NO matching order');
          break;
        }
        if (isStaleSession(order, session)) {
          wlog(event.type, event.id, '→', order.orderNumber,
            'ignored — expired session is not the order\'s current session');
          break;
        }
        if (order.paymentStatus === 'pending') {
          order.paymentStatus = 'cancelled';
          order.status = 'cancelled';
          order.paymentFailureReason = 'Checkout session expired before payment';
          stampEvent(order, event);
          await order.save({ validateModifiedOnly: true });
          wlog(event.type, event.id, '→', order.orderNumber, 'marked CANCELLED (session expired)');
          logPaymentEvent(order, '✖ انتهت جلسة الدفع دون إتمام — أُلغي الطلب').catch(() => {});
          // Cancelled order → its held units go back on sale immediately
          await releaseOrderStock(order).catch((err) =>
            wlog('stock release failed for', order.orderNumber, ':', err.message)
          );
          // The customer no longer awaits payment on this order — drop the
          // Pending Order role unless another order still awaits. Fire-safe.
          User.findById(order.user)
            .select('discordId')
            .then((customer) =>
              syncPendingRole(customer, {
                excludeOrderId: order._id,
                trigger: 'تلقائي (انتهاء جلسة الدفع)',
                order,
              })
            )
            .catch(() => {});
        } else {
          wlog(event.type, event.id, '→', order.orderNumber,
            `ignored — paymentStatus=${order.paymentStatus}`);
        }
        break;
      }

      case 'checkout.session.async_payment_failed': {
        const session = event.data.object;
        const order = await findOrderBySession(session);
        if (!order) {
          wlog(event.type, event.id, 'session', session.id, '→ NO matching order');
          break;
        }
        if (isStaleSession(order, session)) {
          wlog(event.type, event.id, '→', order.orderNumber,
            'ignored — failed session is not the order\'s current session');
          break;
        }
        if (order.paymentStatus === 'pending') {
          order.paymentStatus = 'failed';
          order.status = 'payment_failed';
          order.paymentFailureReason = 'Asynchronous payment failed';
          stampEvent(order, event);
          await order.save({ validateModifiedOnly: true });
          wlog(event.type, event.id, '→', order.orderNumber, 'marked FAILED (async payment)');
          logPaymentEvent(order, '🚫 فشل الدفع (طريقة دفع غير فورية)').catch(() => {});
        } else {
          wlog(event.type, event.id, '→', order.orderNumber,
            `ignored — paymentStatus=${order.paymentStatus}`);
        }
        break;
      }

      case 'payment_intent.payment_failed': {
        // Card declines inside Checkout keep the session open and retryable, so
        // this only records the reason — it never flips a pending order to failed
        const pi = event.data.object;
        let order = await Order.findOne({ stripePaymentIntentId: pi.id });
        if (!order && pi.metadata?.orderId) {
          order = await Order.findById(pi.metadata.orderId).catch(() => null);
        }
        if (!order) {
          wlog(event.type, event.id, 'pi', pi.id, '→ NO matching order (informational)');
          break;
        }
        if (order.paymentStatus !== 'paid') {
          order.paymentFailureReason = pi.last_payment_error?.message || 'Payment attempt failed';
          stampEvent(order, event);
          await order.save({ validateModifiedOnly: true });
          wlog(event.type, event.id, '→', order.orderNumber, 'failure reason recorded');
          logPaymentEvent(order, '⚠️ فشلت محاولة دفع (الجلسة ما زالت قابلة لإعادة المحاولة)').catch(() => {});
        }
        break;
      }

      default:
        wlog(event.type, event.id, '— unhandled event type, acknowledged');
        break;
    }
    res.json({ received: true });
  } catch (err) {
    wlog('handler ERROR for', event?.type, event?.id, ':', err.message);
    logError({
      module: 'routes/stripeWebhook.js',
      operation: `handle ${event?.type || 'unknown event'}`,
      err,
      ref: event?.id,
    }).catch(() => {});
    res.status(500).json({ message: 'Webhook handler error' });
  }
}
