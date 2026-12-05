import { Router } from 'express';
import Service from '../models/Service.js';
import Category from '../models/Category.js';
import SiteSettings from '../models/SiteSettings.js';
import PortfolioItem from '../models/PortfolioItem.js';
import SitePolicy, { POLICY_KEYS } from '../models/SitePolicy.js';
import HomepageAd, { AD_PLACEMENTS, LEGACY_PLACEMENTS } from '../models/HomepageAd.js';
import HomeGroup from '../models/HomeGroup.js';
import ServiceReview from '../models/ServiceReview.js';
import { getActiveServiceDiscount, buildPublicPricing, round2 } from '../lib/pricing.js';
import { localizeDoc, localizeDocs } from '../lib/localize.js';
import { getRate } from '../lib/fx.js';
import { stripeEnabled } from '../lib/stripe.js';
import { resolveCurrency, availableCurrencies } from '../lib/currency.js';
import { publicStock, isPurchasable, availableStock } from '../lib/stock.js';
import { displayRating, schemaRating } from '../lib/ratings.js';

const router = Router();

// Internal automation/admin fields the public storefront never needs.
// Excluded from all public service responses so Discord role IDs and
// automation flags stay server-side only.
// priceAmount and the raw discount config are needed server-side to COMPUTE
// discountInfo, so they are selected here and stripped in toPublicService().
const PUBLIC_SERVICE_HIDDEN =
  '-discordRoleId -autoCreateTicket -autoGrantRoleOnPayment -imageKey -slugHistory';

// Maps a service document to its public shape: raw pricing internals are
// replaced by a computed, customer-safe discountInfo (absent when no offer
// is active — the storefront then renders exactly as before).
function toPublicService(doc, currency = 'usd', locale = 'ar') {
  // English overlay first (title/descriptions/features/questions/…) — the
  // response stays flat, so components never know locales exist. Pricing,
  // stock and rating derivations below read the RAW doc counters, which are
  // not localizable fields.
  const s = localizeDoc(doc, locale);
  if (s.category) s.category = localizeDoc(s.category, locale);
  // Stored amounts are USD; the presentment currency converts at this
  // boundary only. A missing rate can't happen for a resolved currency
  // (resolveCurrency only returns servable ones), but degrade to 1 anyway.
  const rate = getRate(currency) ?? 1;
  const active = getActiveServiceDiscount(doc);
  if (active) {
    s.discountInfo = {
      active: true,
      percent: active.percent,
      originalAmount: round2(active.originalAmount * rate),
      finalAmount: round2(active.finalAmount * rate),
      endsAt: active.endsAt,
    };
  }
  // Derived, customer-safe pricing: displayPrice/displayOriginalPrice/
  // displayFinalPrice/currency/payable/hasActiveDiscount. The storefront
  // reads `payable` from here instead of guessing from priceType flags.
  Object.assign(s, buildPublicPricing(doc, { stripeEnabled, currency, rate }));
  delete s.priceAmount;
  delete s.discount;

  // Quantity config, stated EXPLICITLY rather than left to flow through the
  // denylist by accident — the storefront stepper reads these bounds, and the
  // server re-checks them on every order anyway (lib/cart.js quantityIssue).
  // Gated on `payable`: quantity only means anything where a unit price is
  // actually charged, so a quote service never advertises a stepper.
  const quantityAllowed = s.payable === true && doc.allowQuantity === true;
  s.allowQuantity = quantityAllowed;
  s.minQuantity = quantityAllowed ? Math.max(1, doc.minQuantity || 1) : 1;
  s.maxQuantity = quantityAllowed ? Math.max(s.minQuantity, doc.maxQuantity || 1) : 1;

  // Derived, customer-safe stock/rating/sales shapes. The RAW counters are
  // deleted below (same discipline as priceAmount): what customers can act on
  // is `stock` (enabled/inStock/lowStock/remaining — the exact number only
  // leaks below the low-stock threshold), `rating` (blended display figure),
  // `soldTotal` and the single buy/no-buy verdict `purchasable`.
  s.stock = publicStock(doc);
  s.rating = displayRating(doc);
  // Real approved reviews only (null when none) — the ONLY rating the client
  // may put in JSON-LD; `rating` above is the blended marketing display.
  // See the truthfulness rule in lib/seo.js.
  s.schemaRating = schemaRating(doc);
  s.soldTotal = (doc.soldCount || 0) + (doc.soldCountBaseline || 0);
  s.purchasable = isPurchasable(doc);
  // The stepper can never offer more units than actually remain
  const remaining = availableStock(doc);
  if (Number.isFinite(remaining)) {
    s.maxQuantity = Math.max(1, Math.min(s.maxQuantity, remaining));
  }
  delete s.stockEnabled; // already exposed as stock.enabled
  delete s.stockQuantity;
  delete s.stockReserved;
  delete s.lowStockThreshold;
  delete s.ratingSum;
  delete s.ratingCount;
  delete s.baselineRatingAverage;
  delete s.baselineRatingCount;
  delete s.soldCount;
  delete s.soldCountBaseline;
  return s;
}

// GET /api/policies/:key — active policy only (terms | refund)
router.get('/policies/:key', async (req, res, next) => {
  try {
    const { key } = req.params;
    if (!POLICY_KEYS.includes(key)) {
      return res.status(404).json({ message: 'السياسة غير موجودة' });
    }
    const policy = await SitePolicy.findOne({ key, isActive: true }).select(
      'key title content version updatedAt en'
    );
    if (!policy) return res.status(404).json({ message: 'السياسة غير متوفرة حالياً' });
    res.json(localizeDoc(policy, req.locale));
  } catch (err) {
    next(err);
  }
});

// GET /api/services
router.get('/services', async (req, res, next) => {
  try {
    const currency = resolveCurrency(req);
    const services = await Service.find()
      .select(PUBLIC_SERVICE_HIDDEN)
      .populate('category', 'name slug visible en')
      .sort({ sortOrder: 1, createdAt: -1 });
    res.json(services.map((s) => toPublicService(s, currency, req.locale)));
  } catch (err) {
    next(err);
  }
});

// GET /api/services/:slug — resolves the current slug first, then falls back
// to a previous slug (slugHistory) so renamed services keep resolving in-app.
router.get('/services/:slug', async (req, res, next) => {
  try {
    let service = await Service.findOne({ slug: req.params.slug })
      .select(PUBLIC_SERVICE_HIDDEN)
      .populate('category', 'name slug en');
    if (!service) {
      service = await Service.findOne({ slugHistory: req.params.slug })
        .select(PUBLIC_SERVICE_HIDDEN)
        .populate('category', 'name slug en');
    }
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    res.json(toPublicService(service, resolveCurrency(req), req.locale));
  } catch (err) {
    next(err);
  }
});

// GET /api/services/:slug/reviews — APPROVED reviews only, paginated, plus
// the 5→1 star distribution of the whole approved set. Lives here (not in
// routes/reviews.js) because publicRoutes owns the /api/services/* namespace
// — a second router on the same parent path would be mount-order sensitive.
router.get('/services/:slug/reviews', async (req, res, next) => {
  try {
    let service = await Service.findOne({ slug: req.params.slug }).select('_id');
    if (!service) {
      service = await Service.findOne({ slugHistory: req.params.slug }).select('_id');
    }
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });

    const PAGE_SIZE = 10;
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const filter = { service: service._id, status: 'approved' };

    const [reviews, total, buckets] = await Promise.all([
      ServiceReview.find(filter)
        .select('rating comment authorName createdAt')
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE),
      ServiceReview.countDocuments(filter),
      ServiceReview.aggregate([
        { $match: filter },
        { $group: { _id: '$rating', count: { $sum: 1 } } },
      ]),
    ]);

    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const bucket of buckets) {
      if (distribution[bucket._id] !== undefined) distribution[bucket._id] = bucket.count;
    }

    res.json({
      reviews,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      distribution,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/categories — S3 keys stay server-side. `group` stays the Arabic
// join/URL key on every locale; the English request additionally carries
// `groupDisplay` (HomeGroup.en.name) so section headings can translate
// without breaking ?section= links or category↔section matching.
router.get('/categories', async (req, res, next) => {
  try {
    const categories = await Category.find({ visible: true })
      .select('-imageKey')
      .sort({ sortOrder: 1, name: 1 });
    const localized = localizeDocs(categories, req.locale);
    if (req.locale === 'en') {
      const groups = await HomeGroup.find({ 'en.name': { $nin: ['', null] } }).select('name en.name');
      const display = new Map(groups.map((g) => [g.name, String(g.en.name).trim()]));
      for (const cat of localized) {
        const d = display.get(String(cat.group || '').trim());
        if (d) cat.groupDisplay = d;
      }
    }
    res.json(localized);
  } catch (err) {
    next(err);
  }
});

// GET /api/settings — public shape only (no internal S3 keys). `currencies`
// is the servable presentment list (enabled ∩ has-a-usable-rate) the
// storefront's currency switcher renders; `currency` is what this request
// resolves to right now.
router.get('/settings', async (req, res, next) => {
  try {
    const settings = await SiteSettings.getSingleton();
    res.json({
      ...localizeDoc(settings.toPublicJSON(), req.locale),
      currencies: availableCurrencies(),
      currency: resolveCurrency(req),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/homepage-ads — ONLY ads that are live right now (active + inside
// their schedule window). Optional ?placement= filter. S3 keys never leave
// the server (toPublicJSON).
router.get('/homepage-ads', async (req, res, next) => {
  try {
    const filter = HomepageAd.activeFilter();
    const { placement } = req.query;
    if (placement !== undefined) {
      if (!AD_PLACEMENTS.includes(placement)) return res.json([]);
      // Match stored legacy values that normalize to the requested placement
      const raws = [
        placement,
        ...Object.keys(LEGACY_PLACEMENTS).filter((k) => LEGACY_PLACEMENTS[k] === placement),
      ];
      filter.placement = { $in: raws };
    }
    const ads = await HomepageAd.find(filter).sort({ placement: 1, sortOrder: 1, createdAt: -1 });
    res.json(ads.map((ad) => ad.toPublicJSON()));
  } catch (err) {
    next(err);
  }
});

// GET /api/home-groups — the homepage's big sections, matched to category
// `group` names client-side. ALL records are returned (a group may carry SEO
// text but no banner yet); consumers that only draw banners already skip
// entries with an empty `image`. Localized seo* fields feed the client-side
// head on /services?section= (the server injects the same pair for crawlers).
router.get('/home-groups', async (req, res, next) => {
  try {
    const groups = await HomeGroup.find().select(
      'name image imageAlt imageWidth imageHeight showTitle seoTitle seoDescription seoKeywords en'
    );
    // `name` is the exact-match join key to Category.group and must stay the
    // Arabic string — the localized text ships separately as displayName.
    const useEn = req.locale === 'en';
    const pick = (enValue, arValue) => {
      const en = String(enValue || '').trim();
      return useEn && en ? en : arValue;
    };
    res.json(
      groups.map((g) => {
        const obj = g.toObject();
        const en = obj.en || {};
        delete obj.en;
        return {
          ...obj,
          imageAlt: pick(en.imageAlt, obj.imageAlt),
          displayName: pick(en.name, obj.name),
          seoTitle: pick(en.seoTitle, obj.seoTitle),
          seoDescription: pick(en.seoDescription, obj.seoDescription),
          seoKeywords: pick(en.seoKeywords, obj.seoKeywords),
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

// Public portfolio shape: S3 keys (cover + gallery) never leave the server.
// localizeDoc overlays en.* (incl. gallery alts by index) BEFORE the gallery
// is stripped down to { url, alt }.
function toPublicPortfolio(doc, locale = 'ar') {
  const item = localizeDoc(doc, locale);
  delete item.imageKey;
  item.gallery = (item.gallery || []).map(({ url, alt }) => ({ url, alt }));
  return item;
}

// GET /api/portfolio
router.get('/portfolio', async (req, res, next) => {
  try {
    const items = await PortfolioItem.find({ visible: true }).sort({
      sortOrder: 1,
      createdAt: -1,
    });
    res.json(items.map((i) => toPublicPortfolio(i, req.locale)));
  } catch (err) {
    next(err);
  }
});

// GET /api/portfolio/:slugOrId — dedicated project page. Resolves by slug
// first; falls back to _id so records created before the slug field existed
// keep a stable public URL. Hidden projects 404 (never exposed).
router.get('/portfolio/:slugOrId', async (req, res, next) => {
  try {
    const { slugOrId } = req.params;
    let item = await PortfolioItem.findOne({ slug: slugOrId, visible: true });
    if (!item && /^[0-9a-fA-F]{24}$/.test(slugOrId)) {
      item = await PortfolioItem.findOne({ _id: slugOrId, visible: true });
    }
    if (!item) return res.status(404).json({ message: 'المشروع غير موجود' });

    // Related projects: same category first, newest fill-up — never the item itself
    const relatedFilter = { visible: true, _id: { $ne: item._id } };
    const sameCategory = item.category
      ? await PortfolioItem.find({ ...relatedFilter, category: item.category })
          .sort({ sortOrder: 1, createdAt: -1 })
          .limit(3)
      : [];
    let related = sameCategory;
    if (related.length < 3) {
      const fill = await PortfolioItem.find({
        ...relatedFilter,
        _id: { $nin: [item._id, ...related.map((r) => r._id)] },
      })
        .sort({ sortOrder: 1, createdAt: -1 })
        .limit(3 - related.length);
      related = [...related, ...fill];
    }

    res.json({
      ...toPublicPortfolio(item, req.locale),
      related: related.map((r) => toPublicPortfolio(r, req.locale)),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
