import { Router } from 'express';
import Service from '../models/Service.js';
import { requireUser } from '../middleware/auth.js';
import { stripeEnabled } from '../lib/stripe.js';
import { checkCouponForOrder } from '../lib/coupons.js';
import { computeCartPricing, isServicePayable } from '../lib/pricing.js';
import { quantityIssue } from '../lib/cart.js';
import { normalizeOrderRequest } from '../lib/cartRequest.js';

const router = Router();
router.use(requireUser);

// POST /api/coupons/check — validate a coupon for a service and preview the
// price breakdown. Read-only: nothing is reserved until the order is created,
// and the same validation runs again server-side at order creation.
// Response exposes only customer-safe data (no admin/internal coupon fields).
router.post('/check', async (req, res, next) => {
  try {
    const { code } = req.body || {};

    // Accepts the single-service body and the cart body; normalizing through
    // the same helper as order creation keeps the two from drifting.
    const request = normalizeOrderRequest(req.body);
    if (!request.ok) return res.status(400).json({ message: request.message });

    const services = await Service.find({
      _id: { $in: request.lines.map((l) => l.serviceId) },
    });
    const byId = new Map(services.map((s) => [String(s._id), s]));

    const cartItems = [];
    for (const line of request.lines) {
      const service = byId.get(line.serviceId);
      if (!service || !service.available) {
        return res.status(404).json({ message: 'الخدمة غير موجودة أو غير متاحة' });
      }
      // THE shared payable rule — identical to order creation, so a coupon can
      // never preview successfully and then fail when the order is created
      if (!isServicePayable(service, { stripeEnabled })) {
        return res
          .status(400)
          .json({ message: 'أكواد الخصم متاحة فقط للخدمات التي تدعم الدفع الإلكتروني' });
      }
      const issue = quantityIssue(service, line.quantity);
      if (issue) return res.status(400).json({ message: issue });
      cartItems.push({ service, quantity: line.quantity });
    }

    const check = await checkCouponForOrder({ code, cartItems, userId: req.userId });
    if (!check.ok) return res.status(400).json({ message: check.message });

    const pricing = computeCartPricing({ items: cartItems, coupon: check.coupon });
    if (!pricing.ok) return res.status(400).json({ message: pricing.message });

    res.json({
      valid: true,
      code: check.coupon.code,
      pricing,
      appliedTo: pricing.couponAppliedTo,
      message:
        pricing.note === 'service_discount_better'
          ? 'العرض الحالي على الخدمة أفضل من هذا الكوبون — سيُطبق السعر الأفضل لك تلقائياً'
          : '',
    });
  } catch (err) {
    next(err);
  }
});

export default router;
