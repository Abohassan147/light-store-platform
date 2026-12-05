import mongoose from 'mongoose';

// Order-question kinds. `select` = exactly one of the options (radio cards on
// the storefront), `multiselect` = any number of them (checkbox cards); both
// need a non-empty options list, which OPTION_QUESTION_TYPES lets the admin
// sanitizer and the storefront share. Answer validation lives in
// routes/orders.js validateAnswers.
export const QUESTION_TYPES = ['text', 'textarea', 'select', 'multiselect'];
export const OPTION_QUESTION_TYPES = ['select', 'multiselect'];

const serviceSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    shortDescription: { type: String, required: true, trim: true },
    fullDescription: { type: String, default: '' },
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
    // String so prices like "يبدأ من 15$" or "حسب الطلب" both work
    price: { type: String, default: 'حسب الطلب' },
    // Numeric amount (in whole currency units) — required for online payment;
    // Stripe amounts are always computed from this, never from the frontend
    priceAmount: { type: Number, default: 0, min: 0 },
    priceType: { type: String, enum: ['fixed', 'starts_from', 'quote'], default: 'quote' },
    // Direct discount on the service. Only meaningful when priceAmount > 0.
    // Whether it is ACTIVE right now is computed (lib/pricing.js) from
    // enabled + the date window — an expired offer reverts automatically.
    discount: {
      enabled: { type: Boolean, default: false },
      // percent → percent field · price → salePrice field
      type: { type: String, enum: ['percent', 'price'], default: 'percent' },
      percent: { type: Number, default: 0, min: 0, max: 100 },
      salePrice: { type: Number, default: 0, min: 0 },
      startsAt: { type: Date, default: null },
      endsAt: { type: Date, default: null },
    },
    allowOnlinePayment: { type: Boolean, default: false },
    // Multi-quantity purchasing. Off by default, so every pre-existing service
    // keeps behaving exactly as before (quantity forced to 1). Only coherent
    // with priceType 'fixed' — there has to be a unit price to multiply; see
    // validateServiceQuantityConfig in lib/pricing.js. The per-line ceiling in
    // lib/cartLimits.js caps maxQuantity whatever an admin types.
    allowQuantity: { type: Boolean, default: false },
    minQuantity: { type: Number, default: 1, min: 1 },
    maxQuantity: { type: Number, default: 1, min: 1 },
    orderQuestions: [
      {
        label: { type: String, required: true },
        type: { type: String, enum: QUESTION_TYPES, default: 'text' },
        required: { type: Boolean, default: false },
        options: { type: [String], default: [] },
      },
    ],
    deliveryTime: { type: String, default: '' },
    features: { type: [String], default: [] },
    requirements: { type: [String], default: [] },
    // image = public URL (S3 or external); imageKey = S3 object key when the
    // image is uploaded through the admin panel (empty for external URLs)
    image: { type: String, default: '' },
    imageKey: { type: String, default: '' },
    imageAlt: { type: String, default: '', trim: true },
    // Optional per-service SEO overrides. All blank by default — when empty the
    // storefront/sitemap derive title/description/image from the service name,
    // description and image (see lib/seo.js). Never required.
    seoTitle: { type: String, default: '', trim: true },
    seoDescription: { type: String, default: '', trim: true },
    seoKeywords: { type: String, default: '', trim: true },
    seoImage: { type: String, default: '', trim: true },
    // Previous slugs kept so old/indexed links 301-redirect to the current one.
    // Pushed automatically by the admin update route when the slug changes.
    slugHistory: { type: [String], default: [], index: true },
    // Discord integration — role/ticket behavior per service.
    // Discord snowflakes are always strings (they overflow JS numbers).
    discordRoleId: { type: String, default: '' },
    autoCreateTicket: { type: Boolean, default: true },
    // Role is granted ONLY by the verified Stripe webhook path, never before
    autoGrantRoleOnPayment: { type: Boolean, default: false },
    available: { type: Boolean, default: true },
    featured: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
    // --- Stock (opt-in per service). Default OFF = infinite stock, so every
    // pre-existing service keeps behaving exactly as before. What customers
    // can actually buy is stockQuantity - stockReserved (lib/stock.js);
    // stockReserved is managed EXCLUSIVELY by the server through atomic
    // claims — never accepted from the admin form (same principle as imageKey).
    stockEnabled: { type: Boolean, default: false },
    stockQuantity: { type: Number, default: 0, min: 0 }, // unsold units
    stockReserved: { type: Number, default: 0, min: 0 }, // held by unpaid orders
    lowStockThreshold: { type: Number, default: 10, min: 0 }, // below it, the exact number is shown
    // --- Sales counter. soldCount increments only on a verified payment
    // (lib/stock.js recordSoldCount); soldCountBaseline is the admin-entered
    // pre-system figure. The storefront shows their sum — marketing display
    // only, NEVER structured data (see lib/seo.js).
    soldCount: { type: Number, default: 0, min: 0 },
    soldCountBaseline: { type: Number, default: 0, min: 0 },
    // --- Ratings (aggregates, recomputed by lib/ratings.js on every
    // moderation action). The baseline pair is an admin marketing display
    // credit: blended into the UI average, EXCLUDED from JSON-LD — the
    // structured data only ever carries real approved reviews.
    ratingSum: { type: Number, default: 0, min: 0 },
    ratingCount: { type: Number, default: 0, min: 0 },
    baselineRatingAverage: { type: Number, default: 0, min: 0, max: 5 },
    baselineRatingCount: { type: Number, default: 0, min: 0 },
    // --- English content (optional, admin-entered). The base fields above
    // stay the Arabic source of truth; every en.* field that is non-empty
    // overlays its base twin when the request locale is 'en'
    // (lib/localize.js). Absent/empty = automatic Arabic fallback, so no
    // migration and no required input. orderQuestions translations map by
    // INDEX onto the base array (validated on save in routes/admin.js).
    en: {
      title: { type: String, default: '', trim: true },
      shortDescription: { type: String, default: '', trim: true },
      fullDescription: { type: String, default: '' },
      price: { type: String, default: '', trim: true },
      deliveryTime: { type: String, default: '', trim: true },
      features: { type: [String], default: [] },
      requirements: { type: [String], default: [] },
      orderQuestions: {
        type: [
          {
            label: { type: String, default: '' },
            options: { type: [String], default: [] },
          },
        ],
        default: [],
      },
      imageAlt: { type: String, default: '', trim: true },
      seoTitle: { type: String, default: '', trim: true },
      seoDescription: { type: String, default: '', trim: true },
      seoKeywords: { type: String, default: '', trim: true },
    },
  },
  { timestamps: true }
);

export default mongoose.model('Service', serviceSchema);
