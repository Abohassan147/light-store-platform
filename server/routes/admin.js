import { Router } from 'express';
import mongoose from 'mongoose';
import Service, { QUESTION_TYPES, OPTION_QUESTION_TYPES } from '../models/Service.js';
import Category from '../models/Category.js';
import SiteSettings from '../models/SiteSettings.js';
import PortfolioItem from '../models/PortfolioItem.js';
import Order, { ORDER_STATUSES, PAYMENT_STATUSES } from '../models/Order.js';
import ServiceReview, { REVIEW_STATUSES } from '../models/ServiceReview.js';
import Coupon from '../models/Coupon.js';
import User from '../models/User.js';
import SitePolicy, { POLICY_KEYS } from '../models/SitePolicy.js';
import SitePolicyVersion from '../models/SitePolicyVersion.js';
import { applyPolicyEdit } from '../lib/policyVersions.js';
import HomeGroup from '../models/HomeGroup.js';
import ManualTicketTranscript from '../models/ManualTicketTranscript.js';
import FxRates from '../models/FxRates.js';
import { requireAdmin, requireTicketStaff } from '../middleware/auth.js';
import adminMediaRoutes from './adminMedia.js';
import adminHomepageAdsRoutes from './adminHomepageAds.js';
import adminMonitoringRoutes from './adminMonitoring.js';
import { deleteImageIfUnused } from '../lib/media.js';
import { stripe, stripeEnabled } from '../lib/stripe.js';
import { resolveCurrency } from '../lib/currency.js';
import { getRate, fetchFxRates, refreshFxConfig, fxIsFresh, availableCurrencies } from '../lib/fx.js';
import {
  validateServicePricingConfig,
  validateServiceDiscountConfig,
  validateServiceQuantityConfig,
} from '../lib/pricing.js';
import {
  CART_MAX_QTY_PER_LINE,
  MAX_OPEN_TICKETS_CEILING,
  MAX_PENDING_ORDERS_CEILING,
  ORDER_COOLDOWN_MAX_SECONDS,
  MAX_ORDERS_PER_DAY_CEILING,
} from '../lib/cartLimits.js';
import { applyManualPricing } from '../lib/orderPricing.js';
import { releaseOrderStock, commitOrderStock, recordSoldCount } from '../lib/stock.js';
import { recomputeServiceRating } from '../lib/ratings.js';
import {
  logOrderStatusChanged,
  logPriceApproved,
  logPaymentEvent,
} from '../lib/discordLog.js';
import { auditAdmin } from '../lib/adminAudit.js';
import {
  PAID_ACTIVE_MATCH,
  NET_AMOUNT_EXPR,
  NET_LINE_AMOUNT_EXPR,
  GROSS_AMOUNT_EXPR,
  REFUNDED_AMOUNT_EXPR,
} from '../lib/orderStats.js';
import { ORDER_ITEMS_EXPR } from '../lib/orderItems.js';
import {
  RANGES,
  DEFAULT_RANGE,
  rangeSpec,
  bucketKeys,
  zipSeries,
  totalsFrom,
  averageOrderValue,
  conversionRate,
} from '../lib/analytics.js';
import { createOrderTicket, grantServiceRole } from '../lib/orderTickets.js';
import { closeTicketForCancelledOrder } from '../lib/ticketPanel.js';
import {
  syncPendingRole,
  applyPaidRoles,
  applyTierRoles,
  removeRefundRoles,
  syncUserRoles,
  customerLevelReport,
  sanitizeTierInput,
  validateCustomerTiers,
  TIER_KEYS,
} from '../lib/orderRoles.js';
import { logTicketEvent, COLORS } from '../lib/discordLog.js';
import { botReady, getGuild } from '../lib/discordBot.js';

const router = Router();

// Editable abuse limits: [settings key, ceiling from lib/cartLimits.js, Arabic label]
const ABUSE_LIMIT_FIELDS = [
  ['maxOpenTickets', MAX_OPEN_TICKETS_CEILING, 'الحد الأقصى للتذاكر المفتوحة'],
  ['maxPendingOrders', MAX_PENDING_ORDERS_CEILING, 'الحد الأقصى للطلبات غير المدفوعة'],
  ['orderCooldownSeconds', ORDER_COOLDOWN_MAX_SECONDS, 'المهلة بين الطلبات (بالثواني)'],
  ['maxOrdersPerDay', MAX_ORDERS_PER_DAY_CEILING, 'الحد الأقصى للطلبات خلال 24 ساعة'],
];

// ---------- Ticket transcripts (registered BEFORE the admin gate) ----------
// Readable by Admin, Manager AND the ticket Staff role — staff handle
// tickets but get nothing else from the panel. Read-only.

// GET /api/admin/ticket-transcripts — metadata only (no messages), newest first
router.get('/ticket-transcripts', requireTicketStaff, async (req, res, next) => {
  try {
    const transcripts = await ManualTicketTranscript.find()
      .select('-messages')
      .sort({ closedAt: -1 })
      .limit(200);
    res.json(transcripts);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/ticket-transcripts/:id — full transcript with messages
router.get('/ticket-transcripts/:id', requireTicketStaff, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف السجل غير صالح' });
    }
    const transcript = await ManualTicketTranscript.findById(req.params.id);
    if (!transcript) return res.status(404).json({ message: 'السجل غير موجود' });
    res.json(transcript);
  } catch (err) {
    next(err);
  }
});

// Everything below requires Admin or Manager (live Discord role check with
// documented fallbacks — see middleware/auth.js requireAdmin)
router.use(requireAdmin);

// Image upload/delete + media cleanup (S3) — see routes/adminMedia.js
router.use(adminMediaRoutes);

// Homepage ads CRUD (ticker / hero / banners) — see routes/adminHomepageAds.js
router.use(adminHomepageAdsRoutes);

// مركز المراقبة والتحكم — users, sessions, request/security logs, health.
// Inherits requireAdmin above; destructive actions add requireSuperAdmin
// internally (see routes/adminMonitoring.js).
router.use('/monitoring', adminMonitoringRoutes);

// Keeps Arabic and latin letters/digits, turns everything else into dashes
function slugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^؀-ۿa-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function uniqueSlug(Model, base, excludeId) {
  let slug = slugify(base) || 'item';
  let candidate = slug;
  let i = 1;
  const query = () =>
    excludeId ? { slug: candidate, _id: { $ne: excludeId } } : { slug: candidate };
  while (await Model.exists(query())) {
    i += 1;
    candidate = `${slug}-${i}`;
  }
  return candidate;
}

// ---------- Stats ----------

// GET /api/admin/stats
router.get('/stats', async (req, res, next) => {
  try {
    const [
      total,
      available,
      featured,
      categories,
      portfolio,
      totalOrders,
      quoteOrders,
      pendingPayments,
      paidOrders,
      failedPayments,
      inProgressOrders,
      completedOrders,
      revenueAgg,
      pendingAgg,
      fullyRefundedOrders,
    ] = await Promise.all([
      Service.countDocuments(),
      Service.countDocuments({ available: true }),
      Service.countDocuments({ featured: true }),
      Category.countDocuments(),
      PortfolioItem.countDocuments(),
      Order.countDocuments(),
      Order.countDocuments({ status: 'quote_requested' }),
      Order.countDocuments({ status: 'pending_payment' }),
      Order.countDocuments({ paymentStatus: 'paid' }),
      Order.countDocuments({
        $or: [{ paymentStatus: { $in: ['failed', 'cancelled'] } }, { status: 'payment_failed' }],
      }),
      Order.countDocuments({ status: 'in_progress' }),
      Order.countDocuments({ status: 'completed' }),
      // Revenue counts ONLY verified-paid orders, NET of refunds — the same
      // rule the loyalty tiers use (lib/orderStats.js). A fully refunded order
      // is excluded by the $match; partial refunds are subtracted per order.
      // This deliberately reports LESS than a raw $amount sum would: money
      // that was given back was never revenue.
      Order.aggregate([
        { $match: PAID_ACTIVE_MATCH },
        {
          $group: {
            _id: null,
            net: { $sum: NET_AMOUNT_EXPR },
            gross: { $sum: GROSS_AMOUNT_EXPR },
            refunded: { $sum: REFUNDED_AMOUNT_EXPR },
          },
        },
      ]),
      Order.aggregate([
        { $match: { paymentStatus: 'pending' } },
        { $group: { _id: null, total: { $sum: GROSS_AMOUNT_EXPR } } },
      ]),
      Order.countDocuments({ status: 'refunded' }),
    ]);
    res.json({
      totalServices: total,
      availableServices: available,
      unavailableServices: total - available,
      featuredServices: featured,
      totalCategories: categories,
      totalPortfolio: portfolio,
      totalOrders,
      quoteOrders,
      pendingPayments,
      paidOrders,
      failedPayments,
      inProgressOrders,
      completedOrders,
      // Net of refunds — the label the panel already shows ("المدفوعة
      // والمؤكدة فقط") is finally accurate. grossPaid/refundedTotal are
      // returned alongside so the difference is explainable in the UI.
      totalRevenue: revenueAgg[0]?.net || 0,
      grossPaid: revenueAgg[0]?.gross || 0,
      refundedTotal: revenueAgg[0]?.refunded || 0,
      fullyRefundedOrders,
      pendingAmount: pendingAgg[0]?.total || 0,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Analytics ----------

/* Buckets are computed in this timezone. There is no site-wide timezone
   setting, so it is env-configurable and defaults to UTC; the dashboard
   displays the value next to the range picker, because a daily bar silently
   shifted by a few hours reads as wrong data rather than a config choice. */
const ANALYTICS_TZ = process.env.ANALYTICS_TZ || 'UTC';

// Field lists kept next to the pipelines that produce them
const MONEY_FIELDS = [
  'net',
  'gross',
  'refunded',
  'couponDiscount',
  'serviceDiscount',
  'manualDiscount',
  'count',
];

/* One $group of the money figures over an arbitrary paid-window match. */
const moneyGroup = {
  $group: {
    _id: null,
    net: { $sum: NET_AMOUNT_EXPR },
    gross: { $sum: GROSS_AMOUNT_EXPR },
    refunded: { $sum: REFUNDED_AMOUNT_EXPR },
    couponDiscount: { $sum: { $ifNull: ['$pricing.couponDiscountAmount', 0] } },
    serviceDiscount: { $sum: { $ifNull: ['$pricing.serviceDiscountAmount', 0] } },
    manualDiscount: { $sum: { $ifNull: ['$pricing.manualDiscountAmount', 0] } },
    count: { $sum: 1 },
  },
};

// GET /api/admin/analytics?range=7d|30d|12m
router.get('/analytics', async (req, res, next) => {
  try {
    const range = String(req.query.range || DEFAULT_RANGE);
    const spec = rangeSpec(range, new Date(), ANALYTICS_TZ);
    if (!spec) {
      return res.status(400).json({ message: `النطاق غير صالح — المسموح: ${RANGES.join(' | ')}` });
    }
    const { from, to, prevFrom, bucket, format, tz } = spec;
    const dateKey = (field) => ({ $dateToString: { format, date: field, timezone: tz } });

    /* Deliberately Promise.all of separate aggregates rather than one $facet:
       $facet cannot use an index for its sub-pipelines, so a single faceted
       query would collection-scan Orders on every dashboard load. Each
       pipeline below opens with a $match on an already-indexed field
       (paidAt / createdAt / paymentStatus — see Order.js indexes). */
    const [revenueRows, orderRows, currentMoney, previousMoney, pendingAgg, topServices, topCategories] =
      await Promise.all([
        // 1) Revenue per bucket, current AND previous window in one pass.
        //    Orders paid before `paidAt` existed fall back to createdAt; the
        //    $or keeps both branches indexable.
        Order.aggregate([
          {
            $match: {
              ...PAID_ACTIVE_MATCH,
              $or: [
                { paidAt: { $gte: prevFrom, $lte: to } },
                { paidAt: null, createdAt: { $gte: prevFrom, $lte: to } },
              ],
            },
          },
          { $addFields: { at: { $ifNull: ['$paidAt', '$createdAt'] } } },
          {
            $group: {
              _id: dateKey('$at'),
              revenue: { $sum: NET_AMOUNT_EXPR },
              paidOrders: { $sum: 1 },
            },
          },
        ]),

        // 2) Orders CREATED per bucket, with the paid subset stacked on top
        Order.aggregate([
          { $match: { createdAt: { $gte: prevFrom, $lte: to } } },
          {
            $group: {
              _id: dateKey('$createdAt'),
              orders: { $sum: 1 },
              paid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, 1, 0] } },
            },
          },
        ]),

        // 3) Money totals — current window, then the previous one
        Order.aggregate([
          { $match: { ...PAID_ACTIVE_MATCH, paidAt: { $gte: from, $lte: to } } },
          moneyGroup,
        ]),
        Order.aggregate([
          { $match: { ...PAID_ACTIVE_MATCH, paidAt: { $gte: prevFrom, $lt: from } } },
          moneyGroup,
        ]),

        // 4) Money still awaiting confirmation — never counted as revenue
        Order.aggregate([
          { $match: { paymentStatus: 'pending', createdAt: { $gte: from, $lte: to } } },
          { $group: { _id: null, total: { $sum: GROSS_AMOUNT_EXPR }, count: { $sum: 1 } } },
        ]),

        // 5) Best sellers. Counted PER LINE (ORDER_ITEMS_EXPR unwinds a cart
        //    order into its services and a legacy order into its single one),
        //    so a service bought as the second item of a cart is credited
        //    instead of being invisible. Grouped by the service ref but
        //    LABELLED from the order snapshot, so a deleted service still
        //    reports honestly; the $lookup only recovers a live slug for the
        //    admin deep-link.
        Order.aggregate([
          { $match: { ...PAID_ACTIVE_MATCH, paidAt: { $gte: from, $lte: to } } },
          { $project: { item: ORDER_ITEMS_EXPR, amount: 1, refundedAmount: 1, amountUsd: 1, fxRate: 1 } },
          { $unwind: '$item' },
          {
            $group: {
              _id: '$item.service',
              orders: { $sum: 1 },
              netRevenue: { $sum: NET_LINE_AMOUNT_EXPR },
              title: { $first: '$item.serviceSnapshot.title' },
            },
          },
          { $sort: { netRevenue: -1 } },
          { $limit: 8 },
          {
            $lookup: {
              from: 'services',
              localField: '_id',
              foreignField: '_id',
              as: 'live',
              pipeline: [{ $project: { slug: 1 } }],
            },
          },
        ]),

        // 6) Best categories. serviceSnapshot.category is a NAME STRING, not a
        //    ref — it is a historical snapshot, so a renamed category shows
        //    under both names. The UI says so rather than pretending otherwise.
        //    Per line for the same reason as best sellers.
        Order.aggregate([
          { $match: { ...PAID_ACTIVE_MATCH, paidAt: { $gte: from, $lte: to } } },
          { $project: { item: ORDER_ITEMS_EXPR, amount: 1, refundedAmount: 1, amountUsd: 1, fxRate: 1 } },
          { $unwind: '$item' },
          { $match: { 'item.serviceSnapshot.category': { $nin: ['', null] } } },
          {
            $group: {
              _id: '$item.serviceSnapshot.category',
              orders: { $sum: 1 },
              netRevenue: { $sum: NET_LINE_AMOUNT_EXPR },
            },
          },
          { $sort: { netRevenue: -1 } },
          { $limit: 8 },
        ]),
      ]);

    // Split the two windows by bucket key — one query, two dense series
    const keys = bucketKeys(from, to, bucket, tz);
    const prevKeys = bucketKeys(prevFrom, new Date(from.getTime() - 1), bucket, tz);

    const revenueNow = zipSeries(revenueRows, keys, ['revenue', 'paidOrders']);
    const revenuePrev = zipSeries(revenueRows, prevKeys, ['revenue', 'paidOrders']);
    const ordersNow = zipSeries(orderRows, keys, ['orders', 'paid']);
    const ordersPrev = zipSeries(orderRows, prevKeys, ['orders', 'paid']);

    const series = keys.map((key, i) => ({
      key,
      revenue: revenueNow[i].revenue,
      paidOrders: revenueNow[i].paidOrders,
      orders: ordersNow[i].orders,
    }));
    // Index-aligned with `series` so the chart can overlay them directly
    const previousSeries = prevKeys.map((key, i) => ({
      key,
      revenue: revenuePrev[i].revenue,
      paidOrders: revenuePrev[i].paidOrders,
      orders: ordersPrev[i].orders,
    }));

    const pending = totalsFrom(pendingAgg, ['total', 'count']);
    const buildTotals = (agg, createdCount) => {
      const m = totalsFrom(agg, MONEY_FIELDS);
      return {
        orders: createdCount,
        paidOrders: m.count,
        netRevenue: m.net,
        grossPaid: m.gross,
        refunded: m.refunded,
        couponDiscount: m.couponDiscount,
        serviceDiscount: m.serviceDiscount,
        manualDiscount: m.manualDiscount,
        aov: averageOrderValue(m.net, m.count),
        paidConversion: conversionRate(m.count, createdCount),
      };
    };

    const createdNow = ordersNow.reduce((sum, p) => sum + p.orders, 0);
    const createdPrev = ordersPrev.reduce((sum, p) => sum + p.orders, 0);

    res.json({
      range: spec.range,
      timezone: tz,
      bucket,
      from: from.toISOString(),
      to: to.toISOString(),
      previous: { from: prevFrom.toISOString(), to: from.toISOString() },
      currency: resolveCurrency(),
      series,
      previousSeries,
      totals: {
        ...buildTotals(currentMoney, createdNow),
        pendingAmount: pending.total,
        pendingCount: pending.count,
      },
      previousTotals: buildTotals(previousMoney, createdPrev),
      topServices: topServices.map((row) => ({
        serviceId: row._id ? String(row._id) : '',
        title: row.title || 'خدمة محذوفة',
        slug: row.live?.[0]?.slug || '',
        orders: row.orders,
        netRevenue: row.netRevenue,
      })),
      topCategories: topCategories.map((row) => ({
        name: row._id,
        orders: row.orders,
        netRevenue: row.netRevenue,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Alerts ----------

/* Deliberately SEPARATE from /analytics: these are range-independent, cheap,
   and the dashboard must still show "3 orders need review" even when the
   analytics aggregation is slow or fails.

   Explicitly NOT included: the media orphan scan (GET /media/orphans). It
   enumerates the whole S3 bucket — far too expensive to run on every
   dashboard load. It stays on-demand in MediaManage. */

// GET /api/admin/alerts
router.get('/alerts', async (req, res, next) => {
  try {
    const [
      reviewOrders,
      quotesAwaitingPrice,
      pendingPayments,
      paymentFailed,
      services,
      categories,
      groups,
      serviceCountsByCategory,
    ] = await Promise.all([
      Order.find({ needsAdminReview: true })
        .select('orderNumber adminReviewReason')
        .sort({ createdAt: -1 })
        .limit(10),
      Order.countDocuments({ status: 'quote_requested' }),
      Order.countDocuments({ status: 'pending_payment' }),
      Order.countDocuments({
        $or: [{ paymentStatus: { $in: ['failed', 'cancelled'] } }, { status: 'payment_failed' }],
      }),
      // Only the fields the pricing validators read
      Service.find().select('title slug priceType priceAmount allowOnlinePayment discount visible'),
      Category.find().select('name slug group visible').sort({ sortOrder: 1, name: 1 }),
      HomeGroup.find().select('name'),
      Service.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
    ]);

    /* Pricing problems come from the SAME validators the save path uses
       (lib/pricing.js) — never a second copy of the rules, or the dashboard
       would flag configurations the server happily accepts (and vice versa). */
    const pricingIssues = [];
    for (const s of services) {
      const reason =
        validateServicePricingConfig({
          priceType: s.priceType,
          allowOnlinePayment: s.allowOnlinePayment,
          priceAmount: s.priceAmount,
        }) ||
        validateServiceDiscountConfig(s.discount, {
          priceType: s.priceType,
          priceAmount: s.priceAmount,
        });
      if (reason) pricingIssues.push({ _id: String(s._id), title: s.title, reason });
    }

    const countByCategoryId = new Map(
      serviceCountsByCategory.map((row) => [String(row._id), row.count])
    );
    const emptyCategories = categories
      .filter((c) => !countByCategoryId.get(String(c._id)))
      .map((c) => ({ _id: String(c._id), name: c.name, slug: c.slug }));

    // A section name is "in play" if a HomeGroup record exists OR a category
    // simply carries the name in its free-text `group` field
    const namesInUse = new Set(
      categories.map((c) => String(c.group || '').trim()).filter(Boolean)
    );
    const emptySections = groups
      .filter((g) => !namesInUse.has(String(g.name).trim()))
      .map((g) => ({ _id: String(g._id), name: g.name }));

    const categoriesWithoutSection = categories.filter((c) => !String(c.group || '').trim());
    // Hidden, yet still holding products — usually an accident
    const hiddenWithServices = categories
      .filter((c) => c.visible === false && countByCategoryId.get(String(c._id)))
      .map((c) => ({ _id: String(c._id), name: c.name, slug: c.slug }));

    const bucket = (items, count) => ({ count: count ?? items.length, items });

    res.json({
      ordersNeedingReview: bucket(
        reviewOrders.map((o) => ({
          _id: String(o._id),
          orderNumber: o.orderNumber,
          adminReviewReason: o.adminReviewReason || '',
        }))
      ),
      quotesAwaitingPrice: bucket([], quotesAwaitingPrice),
      pendingPayments: bucket([], pendingPayments),
      paymentFailed: bucket([], paymentFailed),
      pricingIssues: bucket(pricingIssues.slice(0, 10), pricingIssues.length),
      emptyCategories: bucket(emptyCategories.slice(0, 10), emptyCategories.length),
      emptySections: bucket(emptySections.slice(0, 10), emptySections.length),
      categoriesWithoutSection: bucket(
        categoriesWithoutSection
          .slice(0, 10)
          .map((c) => ({ _id: String(c._id), name: c.name, slug: c.slug })),
        categoriesWithoutSection.length
      ),
      hiddenCategoriesWithServices: bucket(
        hiddenWithServices.slice(0, 10),
        hiddenWithServices.length
      ),
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Services ----------

// Exported for tests (test/multiselectQuestions.test.js).
export function sanitizeQuestions(questions) {
  if (!Array.isArray(questions)) return undefined;
  return questions
    .filter((q) => q && String(q.label || '').trim())
    .map((q) => {
      const options = Array.isArray(q.options)
        ? q.options.map((o) => String(o).trim()).filter(Boolean)
        : [];
      // A select/multiselect with no options is unanswerable on the
      // storefront — stored as free text instead (the admin form blocks this
      // before it gets here)
      const type =
        QUESTION_TYPES.includes(q.type) && !(OPTION_QUESTION_TYPES.includes(q.type) && !options.length)
          ? q.type
          : 'text';
      return {
        label: String(q.label).trim().slice(0, 200),
        type,
        required: !!q.required,
        options,
      };
    });
}

// null for empty/invalid input so a bad date can never become "Invalid Date"
function parseDateOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// undefined = field absent from the request (keep the stored value);
// otherwise always returns a fully-populated, sanitized discount object
function sanitizeServiceDiscount(d) {
  if (d === undefined) return undefined;
  if (!d || typeof d !== 'object') {
    return { enabled: false, type: 'percent', percent: 0, salePrice: 0, startsAt: null, endsAt: null };
  }
  return {
    enabled: !!d.enabled,
    type: ['percent', 'price'].includes(d.type) ? d.type : 'percent',
    percent: Math.min(100, Math.max(0, Number(d.percent) || 0)),
    salePrice: Math.max(0, Number(d.salePrice) || 0),
    startsAt: parseDateOrNull(d.startsAt),
    endsAt: parseDateOrNull(d.endsAt),
  };
}

// A stored quantity bound is always a whole number in [1, hard ceiling]
const clampQuantity = (value) =>
  Math.min(Math.max(1, Math.trunc(Number(value)) || 1), CART_MAX_QTY_PER_LINE);

// English-content sub-object sanitizers (lib/localize.js overlay). The admin
// form always submits the WHOLE en object, so present = replace, absent =
// keep stored. Everything is optional — empty means "fall back to Arabic".
const enStr = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const enStrArr = (v) => (Array.isArray(v) ? v.map((s) => String(s ?? '').trim()) : []);

function sanitizeServiceEnglish(en) {
  if (en === undefined) return undefined;
  const e = en && typeof en === 'object' ? en : {};
  return {
    title: enStr(e.title, 200),
    shortDescription: enStr(e.shortDescription, 500),
    fullDescription: String(e.fullDescription ?? ''),
    price: enStr(e.price, 100),
    deliveryTime: enStr(e.deliveryTime, 100),
    features: enStrArr(e.features),
    requirements: enStrArr(e.requirements),
    orderQuestions: Array.isArray(e.orderQuestions)
      ? e.orderQuestions.map((q) => ({
          label: enStr(q?.label, 200),
          options: enStrArr(q?.options),
        }))
      : [],
    imageAlt: enStr(e.imageAlt, 200),
    seoTitle: enStr(e.seoTitle, 70),
    seoDescription: enStr(e.seoDescription, 300),
    seoKeywords: enStr(e.seoKeywords, 300),
  };
}

function serviceBody(body) {
  const {
    title,
    shortDescription,
    fullDescription,
    category,
    price,
    priceAmount,
    priceType,
    allowOnlinePayment,
    allowQuantity,
    minQuantity,
    maxQuantity,
    deliveryTime,
    features,
    requirements,
    image,
    available,
    featured,
    sortOrder,
    discordRoleId,
    autoCreateTicket,
    autoGrantRoleOnPayment,
  } = body || {};
  return {
    title,
    shortDescription,
    fullDescription,
    category,
    price,
    priceAmount: priceAmount === undefined ? undefined : Math.max(0, Number(priceAmount) || 0),
    priceType: ['fixed', 'starts_from', 'quote'].includes(priceType) ? priceType : undefined,
    discount: sanitizeServiceDiscount(body?.discount),
    allowOnlinePayment: allowOnlinePayment === undefined ? undefined : !!allowOnlinePayment,
    // Whole units inside the hard per-line ceiling, whatever was typed.
    // Coherence with priceType is checked by validateServiceQuantityConfig.
    allowQuantity: allowQuantity === undefined ? undefined : !!allowQuantity,
    minQuantity: minQuantity === undefined ? undefined : clampQuantity(minQuantity),
    maxQuantity: maxQuantity === undefined ? undefined : clampQuantity(maxQuantity),
    orderQuestions: sanitizeQuestions(body?.orderQuestions),
    deliveryTime,
    features,
    requirements,
    image,
    imageAlt: body?.imageAlt === undefined ? undefined : String(body.imageAlt).trim().slice(0, 200),
    // Optional SEO overrides — trimmed and length-capped, never required.
    // undefined = field absent → keep the stored value.
    seoTitle: body?.seoTitle === undefined ? undefined : String(body.seoTitle).trim().slice(0, 70),
    seoDescription:
      body?.seoDescription === undefined ? undefined : String(body.seoDescription).trim().slice(0, 300),
    seoKeywords:
      body?.seoKeywords === undefined ? undefined : String(body.seoKeywords).trim().slice(0, 300),
    seoImage: body?.seoImage === undefined ? undefined : String(body.seoImage).trim().slice(0, 500),
    // imageKey is intentionally NOT accepted from the client — it is set only
    // by the upload endpoints so cleanup can trust it
    available,
    featured,
    sortOrder,
    // Discord snowflake or empty — anything else is rejected to '' so a typo
    // can never become a role the bot tries to grant
    discordRoleId:
      discordRoleId === undefined
        ? undefined
        : /^\d{17,20}$/.test(String(discordRoleId).trim())
          ? String(discordRoleId).trim()
          : '',
    autoCreateTicket: autoCreateTicket === undefined ? undefined : !!autoCreateTicket,
    autoGrantRoleOnPayment:
      autoGrantRoleOnPayment === undefined ? undefined : !!autoGrantRoleOnPayment,
    en: sanitizeServiceEnglish(body?.en),
    // Stock config + marketing baselines. stockReserved, soldCount, ratingSum
    // and ratingCount are intentionally NOT accepted from the client — the
    // server manages them exclusively through atomic claims and the review
    // recompute (same principle as imageKey above).
    stockEnabled: body?.stockEnabled === undefined ? undefined : !!body.stockEnabled,
    stockQuantity:
      body?.stockQuantity === undefined
        ? undefined
        : Math.max(0, Math.trunc(Number(body.stockQuantity)) || 0),
    lowStockThreshold:
      body?.lowStockThreshold === undefined
        ? undefined
        : Math.max(0, Math.trunc(Number(body.lowStockThreshold)) || 0),
    soldCountBaseline:
      body?.soldCountBaseline === undefined
        ? undefined
        : Math.max(0, Math.trunc(Number(body.soldCountBaseline)) || 0),
    baselineRatingAverage:
      body?.baselineRatingAverage === undefined
        ? undefined
        : Math.min(5, Math.max(0, Number(body.baselineRatingAverage) || 0)),
    baselineRatingCount:
      body?.baselineRatingCount === undefined
        ? undefined
        : Math.max(0, Math.trunc(Number(body.baselineRatingCount)) || 0),
  };
}

// GET /api/admin/services — full documents (the public /services endpoint
// hides priceAmount/discordRoleId/imageKey, which the edit form needs)
router.get('/services', async (req, res, next) => {
  try {
    const services = await Service.find()
      .populate('category', 'name slug')
      .sort({ sortOrder: 1, createdAt: -1 });
    res.json(services);
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/services
router.post('/services', async (req, res, next) => {
  try {
    const data = serviceBody(req.body);
    if (!data.title || !data.shortDescription || !data.category) {
      return res.status(400).json({ message: 'العنوان والوصف المختصر والتصنيف حقول مطلوبة' });
    }
    // A service may never be SAVED in an incoherent pricing state (payable
    // without a chargeable amount, discount/payment on a non-fixed type…) —
    // reject loudly instead of silently degrading to quote flow
    const priceType = data.priceType || 'quote';
    const pricingError = validateServicePricingConfig({
      priceType,
      allowOnlinePayment: data.allowOnlinePayment === true,
      priceAmount: data.priceAmount || 0,
    });
    if (pricingError) return res.status(400).json({ message: pricingError });
    const discountError = validateServiceDiscountConfig(data.discount, {
      priceType,
      priceAmount: data.priceAmount || 0,
    });
    if (discountError) return res.status(400).json({ message: discountError });
    const quantityError = validateServiceQuantityConfig(
      {
        allowQuantity: data.allowQuantity === true,
        minQuantity: data.minQuantity ?? 1,
        maxQuantity: data.maxQuantity ?? 1,
        priceType,
      },
      { maxPerLine: CART_MAX_QTY_PER_LINE }
    );
    if (quantityError) return res.status(400).json({ message: quantityError });
    data.slug = await uniqueSlug(Service, req.body.slug || data.title);
    const service = await Service.create(data);
    res.status(201).json(await service.populate('category', 'name slug'));
    auditAdmin(req, {
      action: 'إنشاء خدمة',
      entity: 'service',
      entityLabel: service.title,
      entityId: service._id,
      after: service,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/services/:id
router.put('/services/:id', async (req, res, next) => {
  try {
    const data = serviceBody(req.body);
    if (!data.title || !data.shortDescription || !data.category) {
      return res.status(400).json({ message: 'العنوان والوصف المختصر والتصنيف حقول مطلوبة' });
    }
    if (req.body.slug) {
      data.slug = await uniqueSlug(Service, req.body.slug, req.params.id);
    }
    // Full document: the pricing checks below need a few fields, the admin
    // audit diff needs the rest
    const existing = await Service.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    // Slug changed → remember the old slug so its indexed/shared links keep
    // working via a 301. Dedupe, drop the now-current slug from history (a
    // revert must never redirect to itself), and cap the list.
    if (data.slug && data.slug !== existing.slug) {
      const history = new Set(existing.slugHistory || []);
      history.add(existing.slug);
      history.delete(data.slug);
      data.slugHistory = [...history].slice(-20);
    }
    // Validate against the values that will be stored AFTER this update
    const effectivePriceType = data.priceType === undefined ? existing.priceType : data.priceType;
    const effectivePriceAmount =
      data.priceAmount === undefined ? existing.priceAmount : data.priceAmount;
    const pricingError = validateServicePricingConfig({
      priceType: effectivePriceType,
      allowOnlinePayment:
        (data.allowOnlinePayment === undefined
          ? existing.allowOnlinePayment
          : data.allowOnlinePayment) === true,
      priceAmount: effectivePriceAmount || 0,
    });
    if (pricingError) return res.status(400).json({ message: pricingError });
    const discountError = validateServiceDiscountConfig(
      data.discount === undefined ? existing.discount : data.discount,
      { priceType: effectivePriceType, priceAmount: effectivePriceAmount }
    );
    if (discountError) return res.status(400).json({ message: discountError });
    const quantityError = validateServiceQuantityConfig(
      {
        allowQuantity:
          (data.allowQuantity === undefined ? existing.allowQuantity : data.allowQuantity) === true,
        minQuantity: data.minQuantity === undefined ? existing.minQuantity : data.minQuantity,
        maxQuantity: data.maxQuantity === undefined ? existing.maxQuantity : data.maxQuantity,
        priceType: effectivePriceType,
      },
      { maxPerLine: CART_MAX_QTY_PER_LINE }
    );
    if (quantityError) return res.status(400).json({ message: quantityError });
    // Admin replaced the uploaded S3 image with a manual URL (or cleared it):
    // detach the key and remove the now-unreferenced object after saving
    const replacesUpload =
      data.image !== undefined && existing.imageKey && data.image !== existing.image;
    if (replacesUpload) data.imageKey = '';
    const service = await Service.findByIdAndUpdate(req.params.id, data, {
      new: true,
      runValidators: true,
    }).populate('category', 'name slug');
    if (replacesUpload) {
      await deleteImageIfUnused(existing.imageKey, { excludeService: service._id });
    }
    res.json(service);
    auditAdmin(req, {
      action: 'تعديل خدمة',
      entity: 'service',
      entityLabel: service.title,
      entityId: service._id,
      before: existing,
      after: service,
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/services/:id
router.delete('/services/:id', async (req, res, next) => {
  try {
    const service = await Service.findByIdAndDelete(req.params.id);
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    // The document is gone, so its own reference no longer counts
    if (service.imageKey) await deleteImageIfUnused(service.imageKey);
    res.json({ message: 'تم حذف الخدمة' });
    auditAdmin(req, {
      action: 'حذف خدمة',
      entity: 'service',
      entityLabel: service.title,
      entityId: service._id,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/services/:id/availability
router.patch('/services/:id/availability', async (req, res, next) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    const wasAvailable = service.available;
    service.available =
      typeof req.body?.available === 'boolean' ? req.body.available : !service.available;
    await service.save();
    res.json(await service.populate('category', 'name slug'));
    auditAdmin(req, {
      action: service.available ? 'تفعيل خدمة' : 'تعطيل خدمة',
      entity: 'service',
      entityLabel: service.title,
      entityId: service._id,
      before: { available: wasAvailable },
      after: { available: service.available },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/services/:id/featured
router.patch('/services/:id/featured', async (req, res, next) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    const wasFeatured = service.featured;
    service.featured =
      typeof req.body?.featured === 'boolean' ? req.body.featured : !service.featured;
    await service.save();
    res.json(await service.populate('category', 'name slug'));
    auditAdmin(req, {
      action: service.featured ? 'تمييز خدمة' : 'إلغاء تمييز خدمة',
      entity: 'service',
      entityLabel: service.title,
      entityId: service._id,
      before: { featured: wasFeatured },
      after: { featured: service.featured },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Service reviews (moderation) ----------
// Reviews are born pending (routes/reviews.js) and appear publicly only after
// approval here. Every transition and deletion re-derives the service's
// rating aggregates from the approved set (lib/ratings.js), so the shown
// stars always match the surviving documents.

// GET /api/admin/reviews?status=&service=&page=
router.get('/reviews', async (req, res, next) => {
  try {
    const filter = {};
    if (REVIEW_STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (mongoose.isValidObjectId(req.query.service)) filter.service = req.query.service;

    const PAGE_SIZE = 20;
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const [reviews, total, pendingCount] = await Promise.all([
      ServiceReview.find(filter)
        .populate('service', 'title slug')
        .populate('user', 'username globalName avatar discordId')
        .populate('order', 'orderNumber')
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
      ServiceReview.countDocuments(filter),
      ServiceReview.countDocuments({ status: 'pending' }),
    ]);
    res.json({
      reviews,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      pendingCount,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/reviews/:id/status — approve / reject (or back to pending)
router.patch('/reviews/:id/status', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف المراجعة غير صالح' });
    }
    const { status } = req.body || {};
    if (!REVIEW_STATUSES.includes(status)) {
      return res.status(400).json({ message: 'حالة غير صالحة' });
    }
    const review = await ServiceReview.findById(req.params.id).populate('service', 'title slug');
    if (!review) return res.status(404).json({ message: 'المراجعة غير موجودة' });

    const oldStatus = review.status;
    review.status = status;
    review.moderationNote = String(req.body?.moderationNote ?? '').slice(0, 500);
    review.moderatedBy = req.adminUserId || null;
    review.moderatedAt = new Date();
    await review.save();
    await recomputeServiceRating(review.service._id);

    res.json(review);
    if (oldStatus !== status) {
      auditAdmin(req, {
        action:
          status === 'approved'
            ? 'اعتماد مراجعة'
            : status === 'rejected'
              ? 'رفض مراجعة'
              : 'إعادة مراجعة للانتظار',
        entity: 'review',
        entityLabel: `${review.service?.title || ''} — ${review.authorName || ''}`,
        entityId: review._id,
        before: { status: oldStatus },
        after: { status, moderationNote: review.moderationNote },
      });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/reviews/:id
router.delete('/reviews/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف المراجعة غير صالح' });
    }
    const review = await ServiceReview.findByIdAndDelete(req.params.id);
    if (!review) return res.status(404).json({ message: 'المراجعة غير موجودة' });
    await recomputeServiceRating(review.service);
    res.json({ message: 'تم حذف المراجعة' });
    auditAdmin(req, {
      action: 'حذف مراجعة',
      entity: 'review',
      entityLabel: review.authorName || String(review._id),
      entityId: review._id,
      before: { status: review.status, rating: review.rating },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Categories ----------

// GET /api/admin/categories (admin sees hidden ones too)
router.get('/categories', async (req, res, next) => {
  try {
    const categories = await Category.find().sort({ sortOrder: 1, name: 1 });
    res.json(categories);
  } catch (err) {
    next(err);
  }
});

// Optional category SEO/description fields — trimmed, length-capped, never
// required. undefined = absent (keep stored value on update).
function categorySeoFields(body) {
  return {
    group: body?.group === undefined ? undefined : String(body.group).trim().slice(0, 60),
    // Banner fields (imageKey is set only by the upload endpoints)
    image: body?.image,
    imageAlt:
      body?.imageAlt === undefined ? undefined : String(body.imageAlt).trim().slice(0, 200),
    imageShowTitle:
      body?.imageShowTitle === undefined ? undefined : Boolean(body.imageShowTitle),
    description:
      body?.description === undefined ? undefined : String(body.description).trim().slice(0, 300),
    seoTitle: body?.seoTitle === undefined ? undefined : String(body.seoTitle).trim().slice(0, 70),
    seoDescription:
      body?.seoDescription === undefined ? undefined : String(body.seoDescription).trim().slice(0, 300),
    seoKeywords:
      body?.seoKeywords === undefined ? undefined : String(body.seoKeywords).trim().slice(0, 300),
    // English overlay (lib/localize.js) — whole-object replace when present
    en:
      body?.en === undefined
        ? undefined
        : {
            name: enStr(body.en?.name, 100),
            description: enStr(body.en?.description, 300),
            imageAlt: enStr(body.en?.imageAlt, 200),
            seoTitle: enStr(body.en?.seoTitle, 70),
            seoDescription: enStr(body.en?.seoDescription, 300),
            seoKeywords: enStr(body.en?.seoKeywords, 300),
          },
  };
}

// POST /api/admin/categories
router.post('/categories', async (req, res, next) => {
  try {
    const { name, icon, visible, sortOrder } = req.body || {};
    if (!name) return res.status(400).json({ message: 'اسم التصنيف مطلوب' });
    const slug = await uniqueSlug(Category, req.body.slug || name);
    const category = await Category.create({
      name,
      slug,
      icon,
      visible,
      sortOrder,
      ...categorySeoFields(req.body),
    });
    res.status(201).json(category);
    auditAdmin(req, {
      action: 'إنشاء تصنيف',
      entity: 'category',
      entityLabel: category.name,
      entityId: category._id,
      after: category,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/categories/:id
router.put('/categories/:id', async (req, res, next) => {
  try {
    const { name, icon, visible, sortOrder } = req.body || {};
    if (!name) return res.status(400).json({ message: 'اسم التصنيف مطلوب' });
    const data = { name, icon, visible, sortOrder, ...categorySeoFields(req.body) };
    if (req.body.slug) data.slug = await uniqueSlug(Category, req.body.slug, req.params.id);
    const before = await Category.findById(req.params.id);
    if (!before) return res.status(404).json({ message: 'التصنيف غير موجود' });
    // Manual URL replaced an uploaded S3 banner — detach and clean up after save
    const replacesUpload =
      data.image !== undefined && before.imageKey && data.image !== before.image;
    if (replacesUpload) data.imageKey = '';
    const category = await Category.findByIdAndUpdate(req.params.id, data, {
      new: true,
      runValidators: true,
    });
    if (!category) return res.status(404).json({ message: 'التصنيف غير موجود' });
    if (replacesUpload) {
      await deleteImageIfUnused(before.imageKey, { excludeCategory: category._id });
    }
    res.json(category);
    auditAdmin(req, {
      action: 'تعديل تصنيف',
      entity: 'category',
      entityLabel: category.name,
      entityId: category._id,
      before,
      after: category,
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/categories/:id
router.delete('/categories/:id', async (req, res, next) => {
  try {
    const inUse = await Service.exists({ category: req.params.id });
    if (inUse) {
      return res
        .status(400)
        .json({ message: 'لا يمكن حذف التصنيف لوجود خدمات مرتبطة به — انقل الخدمات أولاً' });
    }
    const category = await Category.findByIdAndDelete(req.params.id);
    if (!category) return res.status(404).json({ message: 'التصنيف غير موجود' });
    if (category.imageKey) await deleteImageIfUnused(category.imageKey);
    res.json({ message: 'تم حذف التصنيف' });
    auditAdmin(req, {
      action: 'حذف تصنيف',
      entity: 'category',
      entityLabel: category.name,
      entityId: category._id,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Homepage group banners ----------
// One record per "big section" name (Category.group). The record mainly
// carries the admin-uploaded banner image (see routes/adminMedia.js for the
// upload); matching to homepage sections is by exact name.

// GET /api/admin/home-groups
router.get('/home-groups', async (req, res, next) => {
  try {
    res.json(await HomeGroup.find().sort({ name: 1 }));
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/home-groups — create (or return) the record for a name,
// so the panel can upload an image for any group the admin typed.
router.post('/home-groups', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) return res.status(400).json({ message: 'اسم القسم الكبير مطلوب' });
    let group = await HomeGroup.findOne({ name });
    if (!group) {
      group = await HomeGroup.create({ name });
      auditAdmin(req, {
        action: 'إنشاء بانر قسم كبير',
        entity: 'home-group',
        entityLabel: name,
        entityId: group._id,
        after: group,
      });
    }
    res.status(201).json(group);
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/home-groups/:id — rename / overlay-title toggle / alt text.
// Renaming cascades to every category carrying the old name, so the section
// never splits in two because one category kept the previous spelling.
router.put('/home-groups/:id', async (req, res, next) => {
  try {
    const group = await HomeGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ message: 'القسم غير موجود' });
    const before = group.toObject();

    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim().slice(0, 60);
      if (!name) return res.status(400).json({ message: 'اسم القسم مطلوب' });
      if (name !== group.name) {
        const clash = await HomeGroup.findOne({ name, _id: { $ne: group._id } });
        if (clash) return res.status(400).json({ message: 'يوجد قسم آخر بنفس الاسم' });
        await Category.updateMany({ group: group.name }, { $set: { group: name } });
        group.name = name;
      }
    }
    if (req.body?.showTitle !== undefined) group.showTitle = Boolean(req.body.showTitle);
    if (req.body?.imageAlt !== undefined) {
      group.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
    }
    // Preview/SEO overrides for the section's shareable /services?section= link
    if (req.body?.seoTitle !== undefined) {
      group.seoTitle = String(req.body.seoTitle).trim().slice(0, 70);
    }
    if (req.body?.seoDescription !== undefined) {
      group.seoDescription = String(req.body.seoDescription).trim().slice(0, 300);
    }
    if (req.body?.seoKeywords !== undefined) {
      group.seoKeywords = String(req.body.seoKeywords).trim().slice(0, 300);
    }
    // English display name/alt + SEO (display-only overlay — never the join
    // key). Per-key merge: a key absent from the request keeps its saved
    // value, so a panel that edits only some fields can't blank the rest.
    if (req.body?.en !== undefined) {
      const cur = group.en || {};
      const bodyEn = req.body.en || {};
      const merged = {};
      for (const [key, max] of [
        ['name', 60],
        ['imageAlt', 200],
        ['seoTitle', 70],
        ['seoDescription', 300],
        ['seoKeywords', 300],
      ]) {
        merged[key] = bodyEn[key] !== undefined ? enStr(bodyEn[key], max) : cur[key] || '';
      }
      group.en = merged;
    }
    await group.save();
    res.json(group);
    auditAdmin(req, {
      action: 'تعديل قسم كبير',
      entity: 'home-group',
      entityLabel: group.name,
      entityId: group._id,
      before,
      after: group,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/home-groups/:id/categories — set exactly which categories
// belong to this section. Categories dropped from the list have their group
// cleared (they become standalone rows again); nothing else is touched.
router.put('/home-groups/:id/categories', async (req, res, next) => {
  try {
    const group = await HomeGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ message: 'القسم غير موجود' });
    const ids = Array.isArray(req.body?.categoryIds) ? req.body.categoryIds : [];
    const valid = ids.filter((id) => mongoose.isValidObjectId(id));
    if (valid.length !== ids.length) {
      return res.status(400).json({ message: 'قائمة التصنيفات تحتوي معرّفاً غير صالح' });
    }
    await Category.updateMany(
      { group: group.name, _id: { $nin: valid } },
      { $set: { group: '' } }
    );
    if (valid.length) {
      await Category.updateMany({ _id: { $in: valid } }, { $set: { group: group.name } });
    }
    const categories = await Category.find().sort({ sortOrder: 1, name: 1 });
    res.json(categories);
    auditAdmin(req, {
      action: 'تحديث تصنيفات قسم كبير',
      entity: 'home-group',
      entityLabel: group.name,
      entityId: group._id,
      after: { categories: valid.length },
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/home-groups/:id — removes the section entirely: its
// banner record/image and the group name on every category that used it.
// The categories themselves (and their services) are untouched — they simply
// become standalone rows on the homepage again.
router.delete('/home-groups/:id', async (req, res, next) => {
  try {
    const group = await HomeGroup.findByIdAndDelete(req.params.id);
    if (!group) return res.status(404).json({ message: 'القسم غير موجود' });
    if (group.imageKey) await deleteImageIfUnused(group.imageKey);
    await Category.updateMany({ group: group.name }, { $set: { group: '' } });
    res.json({ message: 'تم حذف القسم' });
    auditAdmin(req, {
      action: 'حذف قسم كبير',
      entity: 'home-group',
      entityLabel: group.name,
      entityId: group._id,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Orders ----------

// One orders collection, separated purely by status/paymentStatus filters.
// These tab definitions are the single source of truth for both the list
// endpoint and the meta counters.
const ORDER_TABS = {
  // "كل الطلبات" shows ACTIVE orders only — cancelled/refunded orders are
  // dead and live exclusively in the failed tab (or via an explicit status
  // filter). buildOrdersQuery skips this exclusion when the admin explicitly
  // filters by status/paymentStatus so ملغي/مسترد stay reachable.
  all: { status: { $nin: ['cancelled', 'refunded'] } },
  paid: { paymentStatus: 'paid', status: { $ne: 'refunded' } },
  pending_payment: {
    status: { $nin: ['cancelled', 'refunded'] },
    $or: [{ paymentStatus: 'pending' }, { status: 'pending_payment' }],
  },
  failed: {
    $or: [
      { paymentStatus: { $in: ['failed', 'cancelled', 'refunded'] } },
      { status: { $in: ['payment_failed', 'cancelled', 'refunded'] } },
    ],
  },
  quote: {
    status: { $nin: ['cancelled', 'refunded'] },
    $or: [
      { paymentProvider: 'none' },
      { paymentStatus: 'not_required' },
      { status: 'quote_requested' },
    ],
  },
  in_progress: { status: 'in_progress' },
  completed: { status: 'completed' },
};

async function buildOrdersQuery(params) {
  const { tab, status, paymentStatus, paymentProvider, service, dateFrom, dateTo, search } = params;
  const and = [];

  if (tab && ORDER_TABS[tab] && tab !== 'all') {
    and.push(ORDER_TABS[tab]);
  } else if (!status && !paymentStatus) {
    // Default view: hide terminal cancelled/refunded orders. An explicit
    // status/paymentStatus filter (e.g. حالة: ملغي) bypasses the exclusion.
    and.push(ORDER_TABS.all);
  }
  if (status && ORDER_STATUSES.includes(status)) and.push({ status });
  if (paymentStatus && PAYMENT_STATUSES.includes(paymentStatus)) and.push({ paymentStatus });
  if (paymentProvider && ['none', 'stripe'].includes(paymentProvider)) {
    and.push({ paymentProvider });
  }
  if (service && mongoose.isValidObjectId(service)) and.push({ service });

  if (dateFrom || dateTo) {
    const createdAt = {};
    const from = dateFrom && new Date(dateFrom);
    const to = dateTo && new Date(dateTo);
    if (from && !isNaN(from)) createdAt.$gte = from;
    if (to && !isNaN(to)) {
      to.setHours(23, 59, 59, 999);
      createdAt.$lte = to;
    }
    if (Object.keys(createdAt).length) and.push({ createdAt });
  }

  const term = String(search || '').trim().slice(0, 100);
  if (term) {
    const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const users = await User.find({ $or: [{ username: rx }, { globalName: rx }] })
      .select('_id')
      .limit(200);
    and.push({
      $or: [
        { orderNumber: rx },
        { 'serviceSnapshot.title': rx },
        { user: { $in: users.map((u) => u._id) } },
      ],
    });
  }

  return and.length ? { $and: and } : {};
}

// GET /api/admin/orders — filters: tab, status, paymentStatus, paymentProvider,
// service, dateFrom, dateTo, search (orderNumber/customer/service title)
router.get('/orders', async (req, res, next) => {
  try {
    const query = await buildOrdersQuery(req.query);
    const orders = await Order.find(query)
      .populate('user', 'username globalName discordId avatar')
      .populate('service', 'title slug')
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/orders/meta — per-tab counts for the admin tabs bar.
// Must stay ABOVE /orders/:id so "meta" is not parsed as an id.
router.get('/orders/meta', async (req, res, next) => {
  try {
    const keys = Object.keys(ORDER_TABS);
    const counts = await Promise.all(
      keys.map((k) => Order.countDocuments(ORDER_TABS[k]))
    );
    res.json(Object.fromEntries(keys.map((k, i) => [k, counts[i]])));
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/orders/:id
router.get('/orders/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const order = await Order.findById(req.params.id)
      .populate('user', 'username globalName discordId avatar email')
      .populate('service', 'title slug');
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    res.json(order);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/orders/:id/status
router.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ message: 'حالة غير صالحة' });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const order = await Order.findById(req.params.id).populate('user', 'username globalName discordId');
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    const oldStatus = order.status;
    order.status = status;
    // Evidence stamp for the refund policy's "before/after work started"
    // test — set on the FIRST move into in_progress only, never cleared.
    if (status === 'in_progress' && !order.workStartedAt) {
      order.workStartedAt = new Date();
    }
    // A full refund implies the whole paid amount went back — recorded so the
    // loyalty-tier net-spend math and the admin UI agree. (Partial refunds go
    // through PATCH /orders/:id/refund-amount and keep the order paid.)
    if (status === 'refunded' && !(order.refundedAmount > 0)) {
      order.refundedAmount = order.amount || 0;
    }
    // Cancelling an unpaid order closes its payment state too — the payment
    // column must never keep saying "بانتظار الدفع" for an order nobody can
    // pay anymore, and the pending-payment tab must stop counting it.
    const wasAwaitingPayment = order.paymentStatus === 'pending';
    if (status === 'cancelled' && wasAwaitingPayment) {
      order.paymentStatus = 'cancelled';
      order.paymentFailureReason =
        order.paymentFailureReason || 'Cancelled from the admin panel before payment';
    }
    // validateModifiedOnly: pre-policy-acceptance orders must stay editable
    await order.save({ validateModifiedOnly: true });
    res.json(order);
    // Orders-log AFTER the save; refunds additionally note the payments log
    if (oldStatus !== status) {
      logOrderStatusChanged(order, oldStatus).catch(() => {});
      if (status === 'refunded') {
        logPaymentEvent(order, '↩️ حُدد الطلب كمسترجَع من لوحة الإدارة').catch(() => {});
        // Refund role cleanup: removes THIS order's snapshot service role and
        // conditionally Paid Customer. Idempotent + fire-safe.
        removeRefundRoles(order, order.user).catch(() => {});
      }
      if (status === 'cancelled') {
        // Kill any open checkout session so an old payment link can no longer
        // charge a cancelled order. Best effort — the webhook additionally
        // refuses to mark a cancelled order paid (routes/stripeWebhook.js).
        if (wasAwaitingPayment && stripeEnabled && order.stripeSessionId) {
          stripe.checkout.sessions.expire(order.stripeSessionId).catch(() => {});
        }
        if (wasAwaitingPayment) {
          logPaymentEvent(order, '🚫 أُلغي الطلب من لوحة الإدارة قبل الدفع — أُغلقت جلسة الدفع').catch(() => {});
        }
        // Pending Order goes away only when no other order still awaits payment
        syncPendingRole(order.user, {
          excludeOrderId: order._id,
          trigger: 'تلقائي (بعد إلغاء الطلب)',
          order,
        }).catch(() => {});
        // Held units go back on sale (idempotent — no-op if already released)
        releaseOrderStock(order).catch(() => {});
        // The order is dead → its Discord ticket goes too (transcript saved
        // first, farewell posted in the customer's language). Attributed to
        // the admin's Discord identity when they have one.
        User.findById(req.adminUserId)
          .select('discordId')
          .then((admin) =>
            closeTicketForCancelledOrder(order, { closedByDiscordId: admin?.discordId || '' })
          )
          .catch(() => {});
      }
      if (status === 'paid') {
        // Manual paid (e.g. payment settled outside Stripe): same stock
        // commit + sales count the webhook does, both idempotent and
        // fire-safe — a stock problem never blocks the status change
        commitOrderStock(order)
          .then((stock) => {
            if (stock.oversoldLines.length) {
              return Order.updateOne(
                { _id: order._id },
                {
                  $set: {
                    needsAdminReview: true,
                    adminReviewReason:
                      'Marked paid after the stock reservation expired and the remaining units were sold — resolve stock manually',
                  },
                }
              );
            }
          })
          .catch(() => {});
        recordSoldCount(order).catch(() => {});
      }
      auditAdmin(req, {
        action: 'تغيير حالة طلب',
        entity: 'order',
        entityLabel: order.orderNumber,
        entityId: order._id,
        before: { status: oldStatus },
        after: { status },
      });
    }
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/orders/:id/notes
router.patch('/orders/:id/notes', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const beforeNotes = await Order.findById(req.params.id).select('adminNotes orderNumber');
    if (!beforeNotes) return res.status(404).json({ message: 'الطلب غير موجود' });
    const order = await Order.findByIdAndUpdate(
      req.params.id,
      { adminNotes: String(req.body?.adminNotes ?? '').slice(0, 5000) },
      { new: true }
    );
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    res.json(order);
    auditAdmin(req, {
      action: 'تعديل ملاحظات إدارية على طلب',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      before: { adminNotes: beforeNotes.adminNotes },
      after: { adminNotes: order.adminNotes },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/orders/:id/discord-ticket
router.patch('/orders/:id/discord-ticket', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const beforeTicket = await Order.findById(req.params.id).select('discordTicketUrl orderNumber');
    if (!beforeTicket) return res.status(404).json({ message: 'الطلب غير موجود' });
    const order = await Order.findByIdAndUpdate(
      req.params.id,
      { discordTicketUrl: String(req.body?.discordTicketUrl ?? '').slice(0, 500) },
      { new: true }
    );
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    res.json(order);
    auditAdmin(req, {
      action: 'تعديل رابط تذكرة الطلب',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      before: { discordTicketUrl: beforeTicket.discordTicketUrl },
      after: { discordTicketUrl: order.discordTicketUrl },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/orders/:id/price — approve the final price for a
// quote/starts_from/legacy order and open the Stripe payment path.
// All amounts are recomputed server-side; the browser only supplies raw
// inputs. Guarded by optimistic concurrency (pricingVersion) so a double
// click or a second admin session can never apply a stale price twice.
router.patch('/orders/:id/price', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    if (!stripeEnabled) {
      return res
        .status(503)
        .json({ message: 'الدفع الإلكتروني غير مفعّل حالياً — لا يمكن اعتماد سعر للدفع' });
    }
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });

    // The admin must have seen the CURRENT pricing before approving a new one
    const expectedVersion = Number(req.body?.pricingVersion);
    if (!Number.isFinite(expectedVersion) || expectedVersion !== (order.pricingVersion ?? 1)) {
      return res.status(409).json({
        message: 'تغيّر تسعير هذا الطلب من جلسة أخرى — أعد تحميل الصفحة وحاول مجدداً',
      });
    }

    // Identity from the authenticated session only — never from the browser
    let setByAdmin = null;
    let setByName = 'admin';
    if (req.adminUserId) {
      const adminUser = await User.findById(req.adminUserId).select('username globalName');
      setByAdmin = req.adminUserId;
      setByName = adminUser?.globalName || adminUser?.username || 'admin';
    }

    // Invalidate any open checkout session for the previous price BEFORE the
    // new price is saved — a customer can then never pay a stale amount.
    // Best effort: already-expired/completed sessions throw and are ignored
    // (the webhook's pricingVersion check is the hard backstop).
    const oldSessionId = order.stripeSessionId;
    const previousAmount = order.amount || 0;

    const verdict = applyManualPricing(order, {
      baseAmount: req.body?.baseAmount,
      discountType: req.body?.discountType || '',
      discountValue: req.body?.discountValue ?? 0,
      note: req.body?.note ?? '',
      currency: resolveCurrency(),
      // Admin prices in USD; this converts the approved price into the
      // order's snapshotted presentment currency (getRate → null falls back
      // to USD inside applyManualPricing).
      fxRate: getRate(order.currency),
      setByAdmin,
      setByName,
    });
    if (!verdict.ok) return res.status(verdict.status || 400).json({ message: verdict.message });

    if (oldSessionId) {
      try {
        await stripe.checkout.sessions.expire(oldSessionId);
      } catch {
        // Session already expired/completed — the version check still protects us
      }
    }

    // validateModifiedOnly: pre-policy-acceptance orders must stay priceable
    await order.save({ validateModifiedOnly: true });
    await order.populate([
      { path: 'user', select: 'username globalName discordId avatar email' },
      { path: 'service', select: 'title slug' },
    ]);
    res.json(order);
    // Orders-log after the save. NOT a payment event — nothing was paid yet;
    // the payment log only gets a line when a checkout session is created.
    logPriceApproved(order, {
      serviceTitle: order.serviceSnapshot?.title || order.service?.title,
      customerName: order.user?.globalName || order.user?.username,
      adminName: setByName,
      previousAmount,
    }).catch(() => {});
    auditAdmin(req, {
      action: 'اعتماد / تغيير سعر طلب',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      before: { amount: previousAmount },
      after: { amount: order.amount, priceNote: order.priceNote, pricingVersion: order.pricingVersion },
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Discord retry actions (order details page) ----------
// All idempotent and payment-neutral: they never touch paymentStatus, never
// create a Stripe charge, and repeated clicks are absorbed by the same atomic
// claims / has-role guards the automatic flows use.

// Shared loader for the retry endpoints
async function loadOrderForDiscordAction(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    return null;
  }
  const order = await Order.findById(req.params.id);
  if (!order) {
    res.status(404).json({ message: 'الطلب غير موجود' });
    return null;
  }
  if (!botReady()) {
    res.status(503).json({ message: 'بوت الديسكورد غير متصل حالياً — تعذر تنفيذ الإجراء' });
    return null;
  }
  // locale: the retried ticket must speak the customer's language
  const customer = await User.findById(order.user).select('discordId username globalName locale');
  if (!customer?.discordId) {
    res.status(400).json({ message: 'هذا العميل بلا حساب Discord مرتبط' });
    return null;
  }
  return { order, customer };
}

// POST /api/admin/orders/:id/discord/retry-ticket — recreate the order ticket.
// If the stored channel still exists this is a no-op; a manually deleted
// channel is detected and replaced.
router.post('/orders/:id/discord/retry-ticket', async (req, res, next) => {
  try {
    const ctx = await loadOrderForDiscordAction(req, res);
    if (!ctx) return;
    const { order, customer } = ctx;

    if (order.discordTicketChannelId) {
      const guild = await getGuild();
      const channel = await guild?.channels.fetch(order.discordTicketChannelId).catch(() => null);
      if (channel) {
        return res.json({ message: 'تذكرة الطلب موجودة بالفعل', channelId: channel.id });
      }
      // Channel was deleted manually — clear the stale link and recreate
      order.discordTicketChannelId = '';
      await order.save({ validateModifiedOnly: true });
      logTicketEvent({
        title: '🧹 قناة تذكرة محذوفة يدوياً — سيُعاد إنشاؤها',
        color: COLORS.warn,
        fields: [{ name: 'الطلب', value: order.orderNumber }],
      }).catch(() => {});
    }

    const service = await Service.findById(order.service);
    if (!service) return res.status(404).json({ message: 'خدمة الطلب لم تعد موجودة' });

    // A stuck creation claim (server died mid-creation) must never block the
    // admin's manual retry
    await Order.updateOne({ _id: order._id }, { $set: { ticketCreateClaimedAt: null } }).catch(
      () => {}
    );
    // Naming kind follows what the ticket is FOR at retry time: paid orders
    // get order-*, everything else quote-*
    const ticket = await createOrderTicket(order, service, customer, {
      kind: order.paymentStatus === 'paid' ? 'order' : 'quote',
    });
    if (ticket.created) {
      order.discordTicketChannelId = ticket.channelId;
      order.discordTicketUrl = ticket.url;
      order.ticketCreatedAt = order.ticketCreatedAt || new Date();
      await order.save({ validateModifiedOnly: true });
    }
    auditAdmin(req, {
      action: 'إعادة محاولة إنشاء تذكرة Discord',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      result: ticket.created ? 'نجاح' : 'فشل',
      note: ticket.created
        ? `أُنشئت القناة ${ticket.channelId}`
        : ticket.notInGuild
          ? 'العميل خارج السيرفر'
          : 'لم تُنشأ — راجع سجل التذاكر/الأخطاء',
    });
    res.json(
      ticket.created
        ? { message: 'أُنشئت تذكرة الطلب ✔', channelId: ticket.channelId, url: ticket.url }
        : {
            message: ticket.notInGuild
              ? 'العميل خارج السيرفر — اطلب منه الانضمام ثم أعد المحاولة'
              : 'تعذر إنشاء التذكرة — راجع سجل الأخطاء',
          }
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/orders/:id/discord/retry-service-role — service role only
router.post('/orders/:id/discord/retry-service-role', async (req, res, next) => {
  try {
    const ctx = await loadOrderForDiscordAction(req, res);
    if (!ctx) return;
    const { order, customer } = ctx;
    if (order.paymentStatus !== 'paid') {
      return res.status(400).json({ message: 'رتبة الخدمة تُمنح للطلبات المدفوعة فقط' });
    }
    const service = await Service.findById(order.service);
    const result = await grantServiceRole(order, service, customer, {
      trigger: 'يدوي (من لوحة الإدارة)',
    });
    const messages = {
      'already-granted': 'رتبة الخدمة ممنوحة بالفعل لهذا الطلب',
      'no-role-configured': 'لا رتبة Discord مرتبطة بهذه الخدمة/الطلب',
      'auto-grant-disabled': 'منح الرتبة معطل في إعدادات الخدمة (autoGrantRoleOnPayment)',
      'not-in-guild': 'العميل خارج السيرفر — أعد المحاولة بعد انضمامه',
      error: 'فشل المنح — راجع سجل الرتب والأخطاء',
    };
    auditAdmin(req, {
      action: 'إعادة محاولة منح رتبة الخدمة',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      result: result.done ? 'نجاح' : 'لم تُنفذ',
      note: result.done ? `مُنحت الرتبة ${result.roleId}` : messages[result.reason] || result.reason,
    });
    res.json({ message: result.done ? 'مُنحت رتبة الخدمة ✔' : messages[result.reason] || 'لم تُنفذ' });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/orders/:id/discord/retry-customer-roles — Customer + Paid
// Customer (+ pending cleanup + tier sync) for a PAID order
router.post('/orders/:id/discord/retry-customer-roles', async (req, res, next) => {
  try {
    const ctx = await loadOrderForDiscordAction(req, res);
    if (!ctx) return;
    const { order, customer } = ctx;
    if (order.paymentStatus !== 'paid') {
      return res.status(400).json({ message: 'رتب Customer/Paid Customer تُمنح للطلبات المدفوعة فقط' });
    }
    const result = await applyPaidRoles(order, customer, { trigger: 'يدوي (من لوحة الإدارة)' });
    const messages = {
      'already-claimed': 'رتب الدفع ممنوحة بالفعل لهذا الطلب — استخدم «مزامنة رتب العميل» لإعادة الفحص الكامل',
      'no-discord-id': 'هذا العميل بلا حساب Discord مرتبط',
      'bot-unavailable': 'بوت الديسكورد غير متصل حالياً',
      error: 'فشل المنح — راجع سجل الرتب والأخطاء',
    };
    auditAdmin(req, {
      action: 'إعادة محاولة منح رتب Customer/Paid Customer',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      result: result.done ? 'نجاح' : 'لم تُنفذ',
      note: result.done
        ? `النتائج: ${(result.granted || []).map((g) => `${g.label}=${g.result}`).join('، ') || 'بدون تغييرات'}`
        : result.notInGuild
          ? 'العميل خارج السيرفر'
          : messages[result.reason] || result.reason,
    });
    res.json({
      message: result.done
        ? 'تمت معالجة رتب الدفع ✔'
        : result.notInGuild
          ? 'العميل خارج السيرفر — أعد المحاولة بعد انضمامه'
          : messages[result.reason] || 'لم تُنفذ',
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/orders/:id/discord/sync-roles — full recompute of the
// customer's lifecycle roles from ALL their orders (pending/customer/paid/tiers)
router.post('/orders/:id/discord/sync-roles', async (req, res, next) => {
  try {
    const ctx = await loadOrderForDiscordAction(req, res);
    if (!ctx) return;
    const { order, customer } = ctx;
    const result = await syncUserRoles(customer);
    auditAdmin(req, {
      action: 'إعادة مزامنة رتب العميل حسب طلباته',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      result: result.done ? 'نجاح' : 'لم تُنفذ',
      note: result.done
        ? `تغييرات: ${(result.changes || []).map((c) => `${c.label} (${c.action})`).join('، ') || 'لا شيء'} — المستوى: ${result.tier || 'بدون'}`
        : result.reason,
    });
    const failMessages = {
      'not-in-guild': 'العميل خارج السيرفر',
      'no-discord-id': 'هذا العميل بلا حساب Discord مرتبط',
      'bot-unavailable': 'بوت الديسكورد غير متصل حالياً',
      error: 'فشلت المزامنة — راجع سجل الأخطاء',
    };
    res.json({
      message: result.done
        ? `تمت المزامنة ✔ (${(result.changes || []).length} تغيير)`
        : failMessages[result.reason] || 'لم تُنفذ',
      changes: result.changes || [],
      tier: result.tier ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/orders/:id/customer-level — the order's customer explained:
// eligible paid-order count, net eligible spending, current tier, next tier
// and what's still missing for it. Read-only (no Discord calls).
router.get('/orders/:id/customer-level', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const order = await Order.findById(req.params.id).select('user');
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    const customer = await User.findById(order.user).select('discordId username globalName');
    if (!customer) return res.status(404).json({ message: 'العميل غير موجود' });
    const report = await customerLevelReport(customer);
    res.json({ ...report, hasDiscordId: !!customer.discordId });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/orders/:id/refund-amount — record a PARTIAL refund on a
// paid order. The order stays paid (it still counts as one eligible order);
// the loyalty-tier spend counts amount - refundedAmount. Tier roles recompute
// immediately. Full refunds keep going through status = refunded.
router.patch('/orders/:id/refund-amount', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح' });
    }
    const order = await Order.findById(req.params.id).populate('user', 'username globalName discordId');
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
    if (order.paymentStatus !== 'paid') {
      return res.status(400).json({ message: 'المبلغ المسترد يُسجل على الطلبات المدفوعة فقط' });
    }
    const value = Number(req.body?.refundedAmount);
    if (!Number.isFinite(value) || value < 0 || value > (order.amount || 0)) {
      return res.status(400).json({
        message: `المبلغ المسترد يجب أن يكون بين 0 و ${order.amount || 0}`,
      });
    }
    const before = order.refundedAmount || 0;
    order.refundedAmount = value;
    await order.save({ validateModifiedOnly: true });
    res.json(order);
    // Net spend changed → the loyalty tier may change (fire-safe, idempotent)
    applyTierRoles(order.user, {
      trigger: 'تلقائي (بعد تسجيل استرداد جزئي)',
      order,
    }).catch(() => {});
    logPaymentEvent(
      order,
      `↩️ سُجّل استرداد جزئي: ${value} ${order.currency} (كان ${before})`
    ).catch(() => {});
    auditAdmin(req, {
      action: 'تسجيل مبلغ مسترد جزئياً',
      entity: 'order',
      entityLabel: order.orderNumber,
      entityId: order._id,
      before: { refundedAmount: before },
      after: { refundedAmount: value },
    });
  } catch (err) {
    next(err);
  }
});

// No DELETE for orders on purpose — cancel via status to keep history intact.

// ---------- Coupons ----------

function couponBody(body) {
  return {
    description: String(body?.description ?? '').trim().slice(0, 300),
    type: ['percent', 'amount'].includes(body?.type) ? body.type : undefined,
    value: Math.max(0, Number(body?.value) || 0),
    maxDiscountAmount: Math.max(0, Number(body?.maxDiscountAmount) || 0),
    minOrderAmount: Math.max(0, Number(body?.minOrderAmount) || 0),
    startsAt: parseDateOrNull(body?.startsAt),
    endsAt: parseDateOrNull(body?.endsAt),
    maxUses: Math.max(0, Math.floor(Number(body?.maxUses) || 0)),
    maxUsesPerUser: Math.max(0, Math.floor(Number(body?.maxUsesPerUser) || 0)),
    active: body?.active === undefined ? undefined : !!body.active,
    appliesToAllServices: body?.appliesToAllServices === undefined ? true : !!body.appliesToAllServices,
    services: Array.isArray(body?.services)
      ? body.services.filter((id) => mongoose.isValidObjectId(id))
      : [],
    allowWithServiceDiscount: !!body?.allowWithServiceDiscount,
  };
}

// Arabic validation message, or null when the coupon config is coherent
function validateCouponBody(data) {
  if (!data.type) return 'نوع الخصم مطلوب: نسبة مئوية أو مبلغ ثابت';
  if (!(data.value > 0)) return 'قيمة الخصم يجب أن تكون أكبر من صفر';
  if (data.type === 'percent' && data.value > 100) return 'نسبة الخصم لا يمكن أن تتجاوز 100%';
  if (!data.appliesToAllServices && data.services.length === 0) {
    return 'اختر خدمة واحدة على الأقل أو فعّل التطبيق على جميع الخدمات';
  }
  if (data.startsAt && data.endsAt && data.endsAt <= data.startsAt) {
    return 'تاريخ نهاية الكوبون يجب أن يكون بعد تاريخ بدايته';
  }
  return null;
}

// GET /api/admin/coupons — active list (soft-deleted are archived away),
// each with pendingUses (unpaid reservations) alongside confirmed usedCount
router.get('/coupons', async (req, res, next) => {
  try {
    const coupons = await Coupon.find({ deletedAt: null })
      .populate('services', 'title slug')
      .sort({ createdAt: -1 });
    const pendingAgg = await Order.aggregate([
      {
        $match: {
          'coupon.couponId': { $in: coupons.map((c) => c._id) },
          paymentStatus: 'pending',
        },
      },
      { $group: { _id: '$coupon.couponId', count: { $sum: 1 } } },
    ]);
    const pendingByCoupon = Object.fromEntries(pendingAgg.map((p) => [String(p._id), p.count]));
    res.json(
      coupons.map((c) => ({
        ...c.toObject(),
        pendingUses: pendingByCoupon[String(c._id)] || 0,
      }))
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/coupons
router.post('/coupons', async (req, res, next) => {
  try {
    const code = Coupon.normalizeCode(req.body?.code);
    if (!code) return res.status(400).json({ message: 'كود الكوبون مطلوب' });
    const data = couponBody(req.body);
    const invalid = validateCouponBody(data);
    if (invalid) return res.status(400).json({ message: invalid });
    if (await Coupon.exists({ code })) {
      return res.status(400).json({ message: 'هذا الكود مستخدم بالفعل — اختر كوداً آخر' });
    }
    const coupon = await Coupon.create({ ...data, code, active: data.active !== false });
    res.status(201).json(await coupon.populate('services', 'title slug'));
    auditAdmin(req, {
      action: 'إنشاء كوبون',
      entity: 'coupon',
      entityLabel: coupon.code,
      entityId: coupon._id,
      after: coupon,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/coupons/:id
router.put('/coupons/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الكوبون غير صالح' });
    }
    const data = couponBody(req.body);
    const invalid = validateCouponBody(data);
    if (invalid) return res.status(400).json({ message: invalid });
    if (req.body?.code !== undefined) {
      const code = Coupon.normalizeCode(req.body.code);
      if (!code) return res.status(400).json({ message: 'كود الكوبون مطلوب' });
      if (await Coupon.exists({ code, _id: { $ne: req.params.id } })) {
        return res.status(400).json({ message: 'هذا الكود مستخدم بالفعل — اختر كوداً آخر' });
      }
      data.code = code;
    }
    const beforeCoupon = await Coupon.findOne({ _id: req.params.id, deletedAt: null });
    if (!beforeCoupon) return res.status(404).json({ message: 'الكوبون غير موجود' });
    const coupon = await Coupon.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null },
      data,
      { new: true, runValidators: true }
    ).populate('services', 'title slug');
    if (!coupon) return res.status(404).json({ message: 'الكوبون غير موجود' });
    res.json(coupon);
    auditAdmin(req, {
      action: 'تعديل كوبون',
      entity: 'coupon',
      entityLabel: coupon.code,
      entityId: coupon._id,
      before: beforeCoupon,
      after: coupon,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/coupons/:id/active — quick enable/disable toggle
router.patch('/coupons/:id/active', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الكوبون غير صالح' });
    }
    const coupon = await Coupon.findOne({ _id: req.params.id, deletedAt: null });
    if (!coupon) return res.status(404).json({ message: 'الكوبون غير موجود' });
    const wasActive = coupon.active;
    coupon.active = typeof req.body?.active === 'boolean' ? req.body.active : !coupon.active;
    await coupon.save();
    res.json(await coupon.populate('services', 'title slug'));
    auditAdmin(req, {
      action: coupon.active ? 'تفعيل كوبون' : 'تعطيل كوبون',
      entity: 'coupon',
      entityLabel: coupon.code,
      entityId: coupon._id,
      before: { active: wasActive },
      after: { active: coupon.active },
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/coupons/:id — safe delete: a coupon referenced by any
// order is archived (soft delete, code freed with a suffix) so historical
// order data stays intact; an unused coupon is removed for real.
router.delete('/coupons/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الكوبون غير صالح' });
    }
    const coupon = await Coupon.findOne({ _id: req.params.id, deletedAt: null });
    if (!coupon) return res.status(404).json({ message: 'الكوبون غير موجود' });
    const referenced =
      coupon.usedCount > 0 || (await Order.exists({ 'coupon.couponId': coupon._id }));
    if (referenced) {
      coupon.active = false;
      coupon.deletedAt = new Date();
      coupon.code = `${coupon.code}-DELETED-${Date.now()}`;
      await coupon.save();
      res.json({
        message: 'الكوبون مرتبط بطلبات سابقة — تم تعطيله وأرشفته بدلاً من الحذف النهائي',
        softDeleted: true,
      });
      auditAdmin(req, {
        action: 'أرشفة كوبون (حذف ناعم)',
        entity: 'coupon',
        entityLabel: coupon.code,
        entityId: coupon._id,
        note: 'الكوبون مرتبط بطلبات سابقة — عُطّل وأُرشف بدلاً من الحذف النهائي',
      });
      return;
    }
    await coupon.deleteOne();
    res.json({ message: 'تم حذف الكوبون نهائياً' });
    auditAdmin(req, {
      action: 'حذف كوبون نهائياً',
      entity: 'coupon',
      entityLabel: coupon.code,
      entityId: coupon._id,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Policies ----------

// GET /api/admin/policies
router.get('/policies', async (req, res, next) => {
  try {
    const policies = await SitePolicy.find().sort({ key: 1 });
    res.json(policies);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/policies/:key/versions — superseded texts, newest first.
// This is how a consent stamped "termsVersion: N" on an old order is proven
// after later edits; the live text lives on the SitePolicy document itself.
router.get('/policies/:key/versions', async (req, res, next) => {
  try {
    const { key } = req.params;
    if (!POLICY_KEYS.includes(key)) {
      return res.status(400).json({ message: 'مفتاح السياسة غير صالح' });
    }
    const versions = await SitePolicyVersion.find({ key }).sort({ version: -1 });
    res.json(versions);
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/policies/:key — edit title/content; content change bumps version
router.put('/policies/:key', async (req, res, next) => {
  try {
    const { key } = req.params;
    if (!POLICY_KEYS.includes(key)) {
      return res.status(400).json({ message: 'مفتاح السياسة غير صالح' });
    }
    const title = String(req.body?.title ?? '').trim();
    const content = String(req.body?.content ?? '').trim();
    if (!title || !content) {
      return res.status(400).json({ message: 'العنوان والمحتوى حقلان مطلوبان' });
    }

    // Optional English variant. Kept OUTSIDE the version machinery: the
    // legally-binding consented text is the base content — the translation
    // rides along with whatever version is current.
    const enPolicy =
      req.body?.en === undefined
        ? undefined
        : {
            title: String(req.body.en?.title ?? '').trim().slice(0, 300),
            content: String(req.body.en?.content ?? '').trim(),
          };

    let policy = await SitePolicy.findOne({ key });
    if (!policy) {
      policy = await SitePolicy.create({
        key,
        title,
        content,
        version: 1,
        isActive: true,
        ...(enPolicy !== undefined ? { en: enPolicy } : {}),
      });
      res.status(201).json(policy);
      auditAdmin(req, {
        action: 'إنشاء سياسة',
        entity: 'policy',
        entityLabel: `${key} — ${policy.title}`,
        entityId: policy._id,
        after: { title: policy.title, version: policy.version, isActive: policy.isActive },
      });
      return;
    }

    const beforePolicy = { title: policy.title, version: policy.version, isActive: policy.isActive };
    if (enPolicy !== undefined) policy.en = enPolicy;
    // Archives the outgoing text before any version bump — orders reference
    // policy versions by number, so superseded texts must stay retrievable.
    const contentChanged = await applyPolicyEdit(policy, { title, content });
    res.json(policy);
    auditAdmin(req, {
      action: contentChanged ? 'تعديل سياسة (نسخة جديدة)' : 'تعديل عنوان سياسة',
      entity: 'policy',
      entityLabel: `${key} — ${policy.title}`,
      entityId: policy._id,
      before: beforePolicy,
      after: { title: policy.title, version: policy.version, isActive: policy.isActive },
      note: contentChanged ? 'تغيّر محتوى السياسة — لا يُعرض النص الكامل في السجل' : undefined,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Settings ----------

// Normalizes admin input to a digits-only WhatsApp number (e.g. 972501234567).
// Accepts a plain number or a wa.me / api.whatsapp.com URL.
// Returns '' when cleared, null when the input can't be a valid number.
function sanitizeWhatsappNumber(input) {
  let value = String(input).trim();
  if (!value) return '';
  const urlMatch = value.match(
    /(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:.*&)?phone=)\+?([\d\s\-().]+)/i
  );
  if (urlMatch) value = urlMatch[1];
  else if (/^https?:\/\//i.test(value) || value.includes('/')) return null;
  const digits = value.replace(/\D/g, '');
  // E.164: country code + number, 7-15 digits
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

// GET /api/admin/settings — full settings for the admin form, including
// fields hidden from the public endpoint (customerTiers, abuseLimits).
// Never the S3 key.
router.get('/settings', async (req, res, next) => {
  try {
    const settings = await SiteSettings.getSingleton();
    const obj = settings.toObject({ versionKey: false });
    delete obj.logoGifKey;
    delete obj.backgroundImageKey;
    res.json(obj);
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/currency — FX status for the settings screen: the stored
// rates snapshot (only the currencies the admin can act on), freshness, and
// what the storefront is actually serving right now.
router.get('/currency', async (req, res, next) => {
  try {
    const [settings, fxDoc] = await Promise.all([
      SiteSettings.getSingleton(),
      FxRates.getSingleton(),
    ]);
    const cfg = settings.currencyConfig || {};
    const enabled = (cfg.enabledCurrencies || ['usd']).map((c) => String(c).toLowerCase());
    const storedRates = fxDoc.rates instanceof Map ? Object.fromEntries(fxDoc.rates) : fxDoc.rates || {};
    res.json({
      base: 'usd',
      enabledCurrencies: enabled,
      markupPercent: cfg.markupPercent instanceof Map ? Object.fromEntries(cfg.markupPercent) : cfg.markupPercent || {},
      manualRates: cfg.manualRates instanceof Map ? Object.fromEntries(cfg.manualRates) : cfg.manualRates || {},
      fetchedAt: fxDoc.fetchedAt,
      source: fxDoc.source,
      fresh: fxIsFresh(),
      // Effective rate per enabled currency (manual override + markup applied)
      effectiveRates: Object.fromEntries(
        enabled.filter((c) => c !== 'usd').map((c) => [c, getRate(c)])
      ),
      feedRates: Object.fromEntries(
        enabled.filter((c) => c !== 'usd').map((c) => [c, storedRates[c.toUpperCase()] ?? null])
      ),
      servingCurrencies: availableCurrencies(),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/currency/refresh — fetch fresh rates now instead of
// waiting for the next scheduled sweep.
router.post('/currency/refresh', async (req, res, next) => {
  try {
    await refreshFxConfig();
    const result = await fetchFxRates();
    res.json({ ok: true, ...result, servingCurrencies: availableCurrencies() });
  } catch (err) {
    res.status(502).json({ message: `فشل جلب أسعار الصرف: ${err.message}` });
  }
});

// PUT /api/admin/settings
router.put('/settings', async (req, res, next) => {
  try {
    const settings = await SiteSettings.getSingleton();
    const beforeSettings = settings.toObject();
    const {
      siteName,
      subtitle,
      discordInviteUrl,
      discordTicketUrl,
      socialLinks,
      footerText,
      maintenanceMode,
      supportEmail,
      whatsappNumber,
      discordName,
      businessName,
      responseTime,
      backgroundIntensity,
    } = req.body || {};

    // Background visibility level — fixed allow-list (maps to CSS client-side)
    if (backgroundIntensity !== undefined) {
      if (!['light', 'medium', 'strong'].includes(backgroundIntensity)) {
        return res.status(400).json({ message: 'قيمة شدّة ظهور الخلفية غير صالحة' });
      }
      settings.backgroundIntensity = backgroundIntensity;
    }

    if (whatsappNumber !== undefined) {
      const clean = sanitizeWhatsappNumber(whatsappNumber);
      if (clean === null) {
        return res.status(400).json({
          message: 'رقم واتساب غير صالح — اكتب الرقم مع كود الدولة بدون + أو مسافات، مثال: 972501234567',
        });
      }
      settings.whatsappNumber = clean;
    }

    // Loyalty tiers: sanitized per tier, only known keys. Invalid input
    // (negative thresholds, malformed/duplicate role ids) is rejected before
    // anything is saved; conflicting threshold ordering returns warnings.
    let tierWarnings = [];
    if (req.body?.customerTiers !== undefined) {
      const input = req.body.customerTiers || {};
      const next = {};
      for (const key of TIER_KEYS) {
        if (input[key] === undefined) {
          next[key] = settings.customerTiers?.[key]?.toObject?.() || settings.customerTiers?.[key] || {};
          continue;
        }
        const { error, value } = sanitizeTierInput(input[key], key);
        if (error) return res.status(400).json({ message: error });
        next[key] = value;
      }
      const verdict = validateCustomerTiers(next);
      if (verdict.error) return res.status(400).json({ message: verdict.error });
      tierWarnings = verdict.warnings || [];
      for (const key of TIER_KEYS) {
        if (input[key] !== undefined) settings.customerTiers[key] = next[key];
      }
    }

    // Abuse limits: whole integers only, 0 = "no limit on this dimension",
    // and never above the infrastructure ceiling. Rejected here so the admin
    // sees WHY rather than silently getting a clamped value back; the read
    // path (resolveAbuseLimits) clamps again as defense in depth.
    if (req.body?.abuseLimits !== undefined) {
      const input = req.body.abuseLimits || {};
      for (const [key, ceiling, label] of ABUSE_LIMIT_FIELDS) {
        if (input[key] === undefined) continue;
        const n = Number(input[key]);
        if (!Number.isInteger(n) || n < 0 || n > ceiling) {
          return res
            .status(400)
            .json({ message: `${label} يجب أن يكون رقماً صحيحاً بين 0 و ${ceiling}` });
        }
        settings.abuseLimits[key] = n;
      }
    }

    if (siteName !== undefined) settings.siteName = siteName;
    if (subtitle !== undefined) settings.subtitle = subtitle;
    if (discordInviteUrl !== undefined) settings.discordInviteUrl = discordInviteUrl;
    if (discordTicketUrl !== undefined) settings.discordTicketUrl = discordTicketUrl;
    if (socialLinks !== undefined) {
      settings.socialLinks = { ...settings.socialLinks.toObject(), ...socialLinks };
    }
    if (footerText !== undefined) settings.footerText = footerText;
    if (maintenanceMode !== undefined) settings.maintenanceMode = !!maintenanceMode;
    if (supportEmail !== undefined) settings.supportEmail = String(supportEmail).trim();
    if (discordName !== undefined) settings.discordName = String(discordName).trim();
    if (businessName !== undefined) settings.businessName = String(businessName).trim();
    if (responseTime !== undefined) settings.responseTime = String(responseTime).trim();

    // English variants of the identity strings (lib/localize.js overlay)
    if (req.body?.en !== undefined) {
      settings.en = {
        siteName: enStr(req.body.en?.siteName, 100),
        subtitle: enStr(req.body.en?.subtitle, 200),
        footerText: String(req.body.en?.footerText ?? '').slice(0, 2000),
        responseTime: enStr(req.body.en?.responseTime, 100),
      };
    }

    // Multi-currency configuration (lib/fx.js). Codes are validated by
    // format; the USD base is always kept enabled. Markup is clamped to a
    // sane band; a manual rate of 0/empty removes the override.
    if (req.body?.currencyConfig !== undefined) {
      const input = req.body.currencyConfig || {};
      if (input.enabledCurrencies !== undefined) {
        if (!Array.isArray(input.enabledCurrencies)) {
          return res.status(400).json({ message: 'قائمة العملات المفعّلة غير صالحة' });
        }
        const clean = [...new Set(input.enabledCurrencies.map((c) => String(c).trim().toLowerCase()))];
        if (clean.some((c) => !/^[a-z]{3}$/.test(c))) {
          return res.status(400).json({ message: 'رمز عملة غير صالح — استخدم رموز ISO من ثلاثة أحرف مثل eur' });
        }
        settings.currencyConfig.enabledCurrencies = clean.includes('usd') ? clean : ['usd', ...clean];
      }
      if (input.markupPercent !== undefined) {
        const next = new Map();
        for (const [code, value] of Object.entries(input.markupPercent || {})) {
          const c = String(code).trim().toLowerCase();
          const n = Number(value);
          if (!/^[a-z]{3}$/.test(c)) continue;
          if (!Number.isFinite(n) || n < 0 || n > 50) {
            return res.status(400).json({ message: `هامش العملة ${c} يجب أن يكون بين 0 و 50 بالمئة` });
          }
          if (n > 0) next.set(c, n);
        }
        settings.currencyConfig.markupPercent = next;
      }
      if (input.manualRates !== undefined) {
        const next = new Map();
        for (const [code, value] of Object.entries(input.manualRates || {})) {
          const c = String(code).trim().toLowerCase();
          const n = Number(value);
          if (!/^[a-z]{3}$/.test(c) || c === 'usd') continue;
          if (value !== '' && value != null && (!Number.isFinite(n) || n < 0)) {
            return res.status(400).json({ message: `سعر الصرف اليدوي للعملة ${c} غير صالح` });
          }
          if (n > 0) next.set(c, n);
        }
        settings.currencyConfig.manualRates = next;
      }
    }

    await settings.save();
    // Currency toggles must take effect immediately, not on the next sweep
    await refreshFxConfig().catch(() => {});
    res.json({
      ...settings.toObject({ versionKey: false }),
      logoGifKey: undefined,
      backgroundImageKey: undefined,
      tierWarnings,
    });
    auditAdmin(req, {
      action: 'تعديل إعدادات الموقع',
      entity: 'settings',
      entityLabel: settings.siteName || 'SiteSettings',
      entityId: settings._id,
      before: beforeSettings,
      after: settings,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Portfolio ----------

// GET /api/admin/portfolio (admin sees hidden ones too)
router.get('/portfolio', async (req, res, next) => {
  try {
    const items = await PortfolioItem.find().sort({ sortOrder: 1, createdAt: -1 });
    res.json(items);
  } catch (err) {
    next(err);
  }
});

// Sanitizers for the portfolio body: undefined = "leave unchanged" (PUT is a
// partial-friendly update), everything else is trimmed/capped/validated.
const cleanText = (v, max) => (v === undefined ? undefined : String(v).trim().slice(0, max));
const cleanList = (v, maxItems = 20, maxLen = 60) =>
  v === undefined
    ? undefined
    : (Array.isArray(v) ? v : String(v).split(/[,،]/))
        .map((x) => String(x).trim().slice(0, maxLen))
        .filter(Boolean)
        .slice(0, maxItems);
const cleanUrl = (v) => {
  if (v === undefined) return undefined;
  const url = String(v).trim();
  return /^https?:\/\//i.test(url) ? url.slice(0, 500) : '';
};

function portfolioBody(body) {
  const b = body || {};
  const projectDate =
    b.projectDate === undefined
      ? undefined
      : b.projectDate
        ? new Date(b.projectDate)
        : null;
  return {
    title: b.title,
    slug: cleanText(b.slug, 80)?.toLowerCase().replace(/\s+/g, '-'),
    description: cleanText(b.description, 5000),
    shortDescription: cleanText(b.shortDescription, 300),
    fullDescription: cleanText(b.fullDescription, 20000),
    challenge: cleanText(b.challenge, 5000),
    solution: cleanText(b.solution, 5000),
    results: cleanText(b.results, 5000),
    technologies: cleanList(b.technologies),
    tags: cleanList(b.tags),
    category: cleanText(b.category, 100),
    clientName: cleanText(b.clientName, 120),
    projectDate: Number.isNaN(projectDate?.getTime?.()) ? null : projectDate,
    image: b.image,
    imageAlt: cleanText(b.imageAlt, 200),
    // imageKey/gallery keys are set only by the upload endpoints — never from this body
    link: cleanUrl(b.link),
    featured: b.featured === undefined ? undefined : Boolean(b.featured),
    visible: b.visible,
    sortOrder: b.sortOrder,
    // English overlay (lib/localize.js) — whole-object replace when present
    en:
      b.en === undefined
        ? undefined
        : {
            title: enStr(b.en?.title, 200),
            description: String(b.en?.description ?? '').slice(0, 5000),
            shortDescription: enStr(b.en?.shortDescription, 300),
            fullDescription: String(b.en?.fullDescription ?? '').slice(0, 20000),
            challenge: String(b.en?.challenge ?? '').slice(0, 5000),
            solution: String(b.en?.solution ?? '').slice(0, 5000),
            results: String(b.en?.results ?? '').slice(0, 5000),
            tags: enStrArr(b.en?.tags),
            category: enStr(b.en?.category, 100),
            imageAlt: enStr(b.en?.imageAlt, 200),
            galleryAlts: enStrArr(b.en?.galleryAlts),
          },
  };
}

// POST /api/admin/portfolio
router.post('/portfolio', async (req, res, next) => {
  try {
    const data = portfolioBody(req.body);
    if (!data.title) return res.status(400).json({ message: 'عنوان العمل مطلوب' });
    const item = await PortfolioItem.create(data);
    res.status(201).json(item);
    auditAdmin(req, {
      action: 'إضافة عمل إلى المعرض',
      entity: 'portfolio',
      entityLabel: item.title,
      entityId: item._id,
      after: item,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/portfolio/:id
router.put('/portfolio/:id', async (req, res, next) => {
  try {
    const data = portfolioBody(req.body);
    if (!data.title) return res.status(400).json({ message: 'عنوان العمل مطلوب' });
    // Full document: image checks below need two fields, the audit diff the rest
    const existing = await PortfolioItem.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'العمل غير موجود' });
    const before = existing.toObject();
    // Manual URL replaced an uploaded S3 image — detach and clean up after save
    const replacesUpload =
      data.image !== undefined && existing.imageKey && data.image !== existing.image;
    const oldImageKey = existing.imageKey;
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) existing[key] = value;
    }
    if (replacesUpload) existing.imageKey = '';
    // save() (not findByIdAndUpdate) so validators AND the slug pre-validate
    // hook run — legacy records without a slug get one on their next edit
    const item = await existing.save();
    if (replacesUpload) {
      await deleteImageIfUnused(oldImageKey, { excludePortfolio: item._id });
    }
    res.json(item);
    auditAdmin(req, {
      action: 'تعديل عمل في المعرض',
      entity: 'portfolio',
      entityLabel: item.title,
      entityId: item._id,
      before,
      after: item,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/portfolio/:id/visibility — quick publish/hide toggle
router.patch('/portfolio/:id/visibility', async (req, res, next) => {
  try {
    const item = await PortfolioItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    const wasVisible = item.visible;
    item.visible = typeof req.body?.visible === 'boolean' ? req.body.visible : !item.visible;
    await item.save();
    res.json(item);
    auditAdmin(req, {
      action: item.visible ? 'إظهار عمل في المعرض' : 'إخفاء عمل من المعرض',
      entity: 'portfolio',
      entityLabel: item.title,
      entityId: item._id,
      before: { visible: wasVisible },
      after: { visible: item.visible },
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/portfolio/:id
router.delete('/portfolio/:id', async (req, res, next) => {
  try {
    const item = await PortfolioItem.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    // The document is gone, so its own references no longer count
    if (item.imageKey) await deleteImageIfUnused(item.imageKey);
    for (const g of item.gallery || []) {
      if (g.key) await deleteImageIfUnused(g.key);
    }
    res.json({ message: 'تم حذف العمل' });
    auditAdmin(req, {
      action: 'حذف عمل من المعرض',
      entity: 'portfolio',
      entityLabel: item.title,
      entityId: item._id,
    });
  } catch (err) {
    next(err);
  }
});

// (Ticket transcript routes live ABOVE the requireAdmin gate — staff access)

export default router;
