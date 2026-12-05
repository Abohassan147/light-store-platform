import { Router } from 'express';
import Service from '../models/Service.js';
import User from '../models/User.js';
import SiteSettings from '../models/SiteSettings.js';
import { requireUser } from '../middleware/auth.js';
import { stripeEnabled } from '../lib/stripe.js';
import { resolveCurrency } from '../lib/currency.js';
import { computeCartPricing, convertPricingResult, isServicePayable, getActiveServiceDiscount } from '../lib/pricing.js';
import { getRate } from '../lib/fx.js';
import { checkCouponForOrder } from '../lib/coupons.js';
import { normalizeCartLines } from '../lib/cart.js';
import {
  blocker,
  lineIssueInfo,
  removedEntry,
  REMOVED_ITEMS_BLOCKER,
  EMPTY_CART_BLOCKER,
} from '../lib/cartBlockers.js';
import { resolveAbuseLimits, checkOrderAbuseLimits } from '../lib/abuseLimits.js';
import {
  CART_MAX_LINES,
  CART_MAX_QTY_PER_LINE,
  CART_MAX_TOTAL_UNITS,
} from '../lib/cartLimits.js';

// Server-authoritative cart preview. The cart itself lives in the customer's
// browser (localStorage) because digital services have no stock and nothing to
// reserve — but the browser never computes money. It sends
// [{ serviceId, quantity }] and renders exactly what comes back.
const router = Router();
router.use(requireUser);

// POST /api/cart/preview
// Answers 200 even when lines are invalid: the UI has to be able to show WHICH
// line is the problem, which a 400 with one message cannot express.
router.post('/preview', async (req, res, next) => {
  try {
    const { couponCode = '' } = req.body || {};
    const limits = {
      maxLines: CART_MAX_LINES,
      maxQtyPerLine: CART_MAX_QTY_PER_LINE,
      maxTotalUnits: CART_MAX_TOTAL_UNITS,
    };

    const normalized = normalizeCartLines(req.body?.items);
    if (!normalized.ok) {
      return res.json({
        items: [],
        removed: [],
        pricing: null,
        coupon: null,
        totals: { itemCount: 0, totalUnits: 0 },
        limits,
        canCheckout: false,
        blockers: [
          blocker('invalid_cart', {
            code: normalized.code,
            message: normalized.message,
            params: normalized.params,
          }),
        ],
      });
    }

    const services = await Service.find({
      _id: { $in: normalized.lines.map((l) => l.serviceId) },
    }).populate('category', 'name');
    const byId = new Map(services.map((s) => [String(s._id), s]));

    // A line the customer can no longer buy is REMOVED from the priced cart
    // rather than blocking it — the UI drops it and says why.
    const removed = [];
    const priceable = [];
    for (const line of normalized.lines) {
      const service = byId.get(line.serviceId);
      if (!service) {
        removed.push(removedEntry.gone(line.serviceId));
        continue;
      }
      if (!service.available) {
        removed.push(removedEntry.unavailable(service));
        continue;
      }
      if (!isServicePayable(service, { stripeEnabled })) {
        removed.push(removedEntry.notPayable(service));
        continue;
      }
      // Quantity bounds first, then stock — the same checks POST /api/orders
      // enforces, so the preview never promises what checkout will refuse
      priceable.push({
        service,
        quantity: line.quantity,
        issue: lineIssueInfo(service, line.quantity),
      });
    }

    const blockers = [];
    if (removed.length) blockers.push(REMOVED_ITEMS_BLOCKER());
    for (const line of priceable) {
      if (line.issue) blockers.push(blocker('quantity', line.issue));
    }

    if (!priceable.length) {
      return res.json({
        items: [],
        removed,
        pricing: null,
        coupon: null,
        totals: { itemCount: 0, totalUnits: 0 },
        limits,
        canCheckout: false,
        blockers: blockers.length ? blockers : [EMPTY_CART_BLOCKER()],
      });
    }

    // Coupon: only the CODE is trusted, exactly as at order creation, and via
    // the same shared checker so a preview can never promise what checkout
    // will refuse.
    const cartItems = priceable.map(({ service, quantity }) => ({ service, quantity }));
    let coupon = null;
    let couponInfo = null;
    const code = String(couponCode || '').trim();
    if (code) {
      const check = await checkCouponForOrder({ code, cartItems, userId: req.userId });
      if (check.ok) {
        coupon = check.coupon;
      } else {
        // `code` here is the COUPON code the customer typed; the translation
        // code rides separately as errorCode/errorParams (additive fields —
        // message stays the Arabic fallback for old clients).
        couponInfo = {
          code,
          valid: false,
          message: check.message,
          errorCode: check.code,
          ...(check.params ? { errorParams: check.params } : {}),
          appliedTo: [],
        };
      }
    }

    // All cart math runs in the USD base; the preview converts ONCE here to
    // the customer's presentment currency (identity when it's usd).
    const currency = resolveCurrency(req);
    const fxRate = getRate(currency) ?? 1;
    const pricing = convertPricingResult(computeCartPricing({ items: cartItems, coupon }), fxRate);
    if (!pricing.ok) {
      return res.json({
        items: [],
        removed,
        pricing: null,
        coupon: couponInfo,
        totals: { itemCount: 0, totalUnits: 0 },
        limits,
        canCheckout: false,
        blockers: [
          ...blockers,
          blocker('cart_total', {
            code: pricing.code,
            message: pricing.message,
            params: pricing.params,
          }),
        ],
      });
    }

    if (coupon) {
      const betterDiscount = pricing.note === 'service_discount_better';
      couponInfo = {
        code: coupon.code,
        valid: pricing.couponApplied,
        message: betterDiscount
          ? 'العرض الحالي على الخدمة أفضل من هذا الكوبون — سيُطبق السعر الأفضل لك تلقائياً'
          : '',
        ...(betterDiscount ? { errorCode: 'coupon_service_discount_better' } : {}),
        appliedTo: pricing.couponAppliedTo,
      };
    }

    // The SAME abuse checks POST /api/orders enforces, run in advisory mode so
    // the customer sees the wall before filling in a form rather than as a
    // surprise rejection afterwards.
    const [settings, customer] = await Promise.all([
      SiteSettings.getSingleton(),
      User.findById(req.userId).select('discordId'),
    ]);
    const gate = await checkOrderAbuseLimits({
      userId: req.userId,
      discordId: customer?.discordId || '',
      limits: resolveAbuseLimits(settings),
    });
    // Abuse gates keep their own code as the type too — the client's
    // `b.code === 'pending_orders'` affordance stays true unchanged.
    if (!gate.ok) {
      blockers.push(
        blocker(gate.code, { code: gate.code, message: gate.message, params: gate.params })
      );
    }

    const items = priceable.map(({ service, issue }, i) => {
      const line = pricing.items[i];
      const active = getActiveServiceDiscount(service);
      return {
        serviceId: String(service._id),
        title: service.title,
        slug: service.slug,
        image: service.image || '',
        category: service.category?.name || '',
        quantity: line.quantity,
        allowQuantity: service.allowQuantity === true,
        minQuantity: service.allowQuantity ? Math.max(1, service.minQuantity || 1) : 1,
        maxQuantity: service.allowQuantity ? Math.max(1, service.maxQuantity || 1) : 1,
        unitBasePrice: line.unitBasePrice,
        unitPrice: line.unitPrice,
        lineBase: line.lineBase,
        lineServiceDiscountAmount: line.lineServiceDiscountAmount,
        lineCouponDiscountAmount: line.lineCouponDiscountAmount,
        lineTotal: line.lineTotal,
        hasActiveDiscount: !!active,
        discountPercent: active?.percent || 0,
        // Shipped with the preview so the checkout page needs no extra
        // round trip per service to render its questions
        orderQuestions: (service.orderQuestions || []).map((q) => ({
          label: q.label,
          type: q.type,
          required: !!q.required,
          options: q.options || [],
        })),
        // `issue` keeps its long-standing Arabic-string shape ('' = clean);
        // code/params are additive so the storefront can translate the line.
        issue: issue?.message || '',
        ...(issue ? { issueCode: issue.code, issueParams: issue.params } : {}),
      };
    });

    res.json({
      items,
      removed,
      pricing: {
        basePrice: pricing.basePrice,
        serviceDiscountAmount: pricing.serviceDiscountAmount,
        couponApplied: pricing.couponApplied,
        couponDiscountAmount: pricing.couponDiscountAmount,
        finalPrice: pricing.finalPrice,
        currency,
        note: pricing.note,
      },
      coupon: couponInfo,
      totals: { itemCount: pricing.itemCount, totalUnits: pricing.totalUnits },
      limits,
      canCheckout: blockers.length === 0,
      blockers,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
