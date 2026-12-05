import mongoose from 'mongoose';

// Where an ad can appear on the storefront homepage (canonical values —
// the only ones accepted for new/edited ads)
export const AD_PLACEMENTS = [
  'top_ticker',
  'hero_main',
  'left_rail',
  'right_rail',
  'mid_page',
  'category_spotlight',
];

// Older documents may still carry these values; they are readable (kept in
// the schema enum) and are normalized to their canonical equivalent in every
// public response. Admin writes accept canonical values only.
// hero_side_top/hero_side_bottom were the pre-rail side placements (right and
// left of the hero respectively) — their ads keep working and now feed the
// full-height homepage rails on the same side they always showed on.
export const LEGACY_PLACEMENTS = {
  hero: 'hero_main',
  between_sections: 'mid_page',
  sidebar: 'mid_page',
  hero_side_top: 'right_rail',
  hero_side_bottom: 'left_rail',
};

export function normalizePlacement(placement) {
  return LEGACY_PLACEMENTS[placement] || placement;
}

// Background presets — a fixed allow-list mapped to CSS classes on the client,
// so admin input can never inject arbitrary styles/URLs into the page
export const AD_BACKGROUNDS = ['', 'night', 'gold', 'royal', 'emerald', 'crimson'];

// How the storefront renders the ad's content:
//  - image_with_overlay → only the text the admin explicitly entered is drawn
//    over the image/background (empty fields stay empty, no fallbacks)
//  - image_only         → the uploaded artwork IS the ad: no title, no
//    subtitle, no badge, no CTA, no darkening overlay
// '' (legacy documents saved before this field existed) resolves at read time:
// an ad that carries an image is treated as image_only — uploaded banners
// already contain their own designed text, so overlaying the stored title
// would duplicate it — while text-only ads keep their overlay rendering.
export const AD_CONTENT_MODES = ['', 'image_only', 'image_with_overlay'];

export function resolveContentMode(ad = {}) {
  if (ad.contentMode === 'image_only' || ad.contentMode === 'image_with_overlay') {
    return ad.contentMode;
  }
  return ad.desktopImage || ad.mobileImage ? 'image_only' : 'image_with_overlay';
}

// buttonLink allow-list: internal path (/services?...) or an absolute https URL.
// '' clears the link. Returns null for anything unsafe (javascript:, http:,
// protocol-relative //host, data:, ...).
export function sanitizeAdLink(input) {
  const value = String(input ?? '').trim().slice(0, 500);
  if (!value) return '';
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return url.toString();
  } catch {
    // fall through
  }
  return null;
}

const homepageAdSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    subtitle: { type: String, default: '', trim: true, maxlength: 500 },
    badge: { type: String, default: '', trim: true, maxlength: 60 },
    buttonText: { type: String, default: '', trim: true, maxlength: 60 },
    // Internal path or https URL only — sanitized in the admin routes
    buttonLink: { type: String, default: '', trim: true, maxlength: 500 },
    placement: {
      type: String,
      enum: [...AD_PLACEMENTS, ...Object.keys(LEGACY_PLACEMENTS)],
      required: true,
      default: 'hero_main',
    },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    // Optional schedule window — null means "no bound on that side"
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    // image = public S3 URL; imageKey = S3 object key (homepage/banners/...).
    // Keys are set ONLY by the upload endpoints, never from a request body,
    // and are stripped from every public response (see toPublicJSON).
    desktopImage: { type: String, default: '' },
    desktopImageKey: { type: String, default: '' },
    mobileImage: { type: String, default: '' },
    mobileImageKey: { type: String, default: '' },
    imageAlt: { type: String, default: '', trim: true, maxlength: 200 },
    background: { type: String, enum: AD_BACKGROUNDS, default: '' },
    // '' = legacy/unset → resolved at read time (see resolveContentMode)
    contentMode: { type: String, enum: AD_CONTENT_MODES, default: '' },
  },
  { timestamps: true }
);

homepageAdSchema.index({ placement: 1, sortOrder: 1 });

// Query filter for "visible to customers right now"
homepageAdSchema.statics.activeFilter = function (now = new Date()) {
  return {
    isActive: true,
    $and: [
      { $or: [{ startAt: null }, { startAt: { $lte: now } }] },
      { $or: [{ endAt: null }, { endAt: { $gte: now } }] },
    ],
  };
};

// Customer-facing shape: no S3 keys, no internal bookkeeping, and always a
// canonical placement value (legacy documents keep working transparently)
homepageAdSchema.methods.toPublicJSON = function () {
  const obj = this.toObject({ versionKey: false });
  obj.placement = normalizePlacement(obj.placement);
  // Always an explicit mode — the storefront never re-derives legacy defaults
  obj.contentMode = resolveContentMode(obj);
  delete obj.desktopImageKey;
  delete obj.mobileImageKey;
  delete obj.createdAt;
  delete obj.updatedAt;
  return obj;
};

export default mongoose.model('HomepageAd', homepageAdSchema);
