import Order from '../models/Order.js';
import Coupon from '../models/Coupon.js';
import { validateCoupon } from './pricing.js';

// Loads a coupon by code and fully validates it for (service | cart, user).
// Used by order creation, the cart preview and the coupon preview endpoint so
// the paths can never disagree. Returns { ok: true, coupon } or
// { ok: false, code, message, params? }.
//
// Pass EITHER `service` (single-service flow) or `cartItems`
// ([{ service, quantity }]); validateCoupon normalizes them to one code path.
//
// Usage limits are enforced against RESERVATIONS (pending + paid orders),
// not just confirmed uses — otherwise a customer could open several unpaid
// checkout sessions with a single-use coupon and pay them all later.
// Cancelled/failed/expired orders free their reservation automatically.
export async function checkCouponForOrder({ code, service, cartItems, userId, now = new Date() }) {
  const normalized = Coupon.normalizeCode(code);
  if (!normalized) return { ok: false, code: 'coupon_invalid', message: 'كود الخصم غير صحيح' };

  const coupon = await Coupon.findOne({ code: normalized, deletedAt: null });
  if (!coupon) return { ok: false, code: 'coupon_invalid', message: 'كود الخصم غير صحيح' };

  const reservedFilter = {
    'coupon.couponId': coupon._id,
    paymentStatus: { $in: ['pending', 'paid'] },
  };
  const [totalReserved, userReserved] = await Promise.all([
    coupon.maxUses > 0 ? Order.countDocuments(reservedFilter) : Promise.resolve(0),
    coupon.maxUsesPerUser > 0
      ? Order.countDocuments({ ...reservedFilter, user: userId })
      : Promise.resolve(0),
  ]);

  const verdict = validateCoupon(coupon, { service, cartItems, now, totalReserved, userReserved });
  if (!verdict.ok) return verdict;
  return { ok: true, coupon };
}

// Records a confirmed coupon use exactly once per order. The atomic flag
// flip on the order is the idempotency lock — duplicate/racing Stripe
// webhook deliveries can only win this update once.
export async function recordCouponUsage(order) {
  if (!order?.coupon?.couponId || !order.coupon.code) return false;
  const res = await Order.updateOne(
    { _id: order._id, 'coupon.usageCounted': { $ne: true } },
    { $set: { 'coupon.usageCounted': true } }
  );
  if (res.modifiedCount !== 1) return false;
  await Coupon.updateOne({ _id: order.coupon.couponId }, { $inc: { usedCount: 1 } });
  return true;
}
