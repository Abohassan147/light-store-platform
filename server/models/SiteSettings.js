import mongoose from 'mongoose';

const siteSettingsSchema = new mongoose.Schema(
  {
    siteName: { type: String, default: 'LIGHT STORE' },
    subtitle: { type: String, default: 'Premium Digital Services' },
    discordInviteUrl: { type: String, default: '' },
    discordTicketUrl: { type: String, default: '' },
    socialLinks: {
      discord: { type: String, default: '' },
      instagram: { type: String, default: '' },
      twitter: { type: String, default: '' },
      youtube: { type: String, default: '' },
      tiktok: { type: String, default: '' },
    },
    footerText: { type: String, default: '' },
    maintenanceMode: { type: Boolean, default: false },
    supportEmail: { type: String, default: '' },
    // Digits only, with country code (e.g. 972501234567) — used for wa.me links
    whatsappNumber: { type: String, default: '' },
    discordName: { type: String, default: '' },
    businessName: { type: String, default: 'Light Store' },
    responseTime: { type: String, default: '24 - 48 ساعة' },
    // Animated store logo (navbar) — uploaded from the admin panel through the
    // S3 media system. Both optional so pre-existing settings documents keep
    // working without any migration. The URL is public; the S3 key is
    // server-side bookkeeping for replace/delete and must never reach the
    // public API (see toPublicJSON).
    logoGifUrl: { type: String, default: '' },
    logoGifKey: { type: String, default: '' },
    // Site-wide background image (behind every storefront page) — same S3
    // lifecycle as the logo. Empty URL = the plain black theme background.
    // backgroundIntensity controls how visible the artwork is; the storefront
    // maps it to a fixed opacity + dark overlay, so admin input can never
    // inject arbitrary styles. Default is the lightest, most readable level.
    backgroundImageUrl: { type: String, default: '' },
    backgroundImageKey: { type: String, default: '' },
    backgroundIntensity: {
      type: String,
      enum: ['light', 'medium', 'strong'],
      default: 'light',
    },
    // Loyalty tiers (Regular/Premium/VIP Discord roles). Disabled by default —
    // no tier role is ever touched until an admin enables a tier and sets its
    // thresholds. Counting rules live in lib/orderRoles.js: paid non-refunded
    // orders only, NET spend after discounts and partial refunds, site base
    // currency. A tier is earned only when BOTH thresholds are met (a
    // threshold of 0 means "no requirement on that dimension"). roleId is the
    // admin-configured Discord role; when empty the legacy
    // DISCORD_*_CUSTOMER_ROLE_ID env var (if set) keeps working. priority
    // orders the tiers (highest earned wins); the defaults preserve the
    // regular < premium < vip hierarchy for existing settings documents.
    customerTiers: {
      regular: {
        enabled: { type: Boolean, default: false },
        displayName: { type: String, default: 'Regular Customer', trim: true, maxlength: 100 },
        description: { type: String, default: '', trim: true, maxlength: 300 },
        roleId: { type: String, default: '', trim: true },
        minimumPaidOrders: { type: Number, default: 0, min: 0 },
        minimumTotalSpent: { type: Number, default: 0, min: 0 },
        currency: { type: String, default: '', trim: true, maxlength: 10 },
        priority: { type: Number, default: 1 },
        badgeColor: { type: String, default: '', trim: true, maxlength: 20 },
      },
      premium: {
        enabled: { type: Boolean, default: false },
        displayName: { type: String, default: 'Premium Customer', trim: true, maxlength: 100 },
        description: { type: String, default: '', trim: true, maxlength: 300 },
        roleId: { type: String, default: '', trim: true },
        minimumPaidOrders: { type: Number, default: 0, min: 0 },
        minimumTotalSpent: { type: Number, default: 0, min: 0 },
        currency: { type: String, default: '', trim: true, maxlength: 10 },
        priority: { type: Number, default: 2 },
        badgeColor: { type: String, default: '', trim: true, maxlength: 20 },
      },
      vip: {
        enabled: { type: Boolean, default: false },
        displayName: { type: String, default: 'VIP Customer', trim: true, maxlength: 100 },
        description: { type: String, default: '', trim: true, maxlength: 300 },
        roleId: { type: String, default: '', trim: true },
        minimumPaidOrders: { type: Number, default: 0, min: 0 },
        minimumTotalSpent: { type: Number, default: 0, min: 0 },
        currency: { type: String, default: '', trim: true, maxlength: 10 },
        priority: { type: Number, default: 3 },
        badgeColor: { type: String, default: '', trim: true, maxlength: 20 },
      },
    },
    // Per-customer abuse limits for order creation. These are POLICY (they
    // move with promotions and support capacity), which is why they are
    // editable here instead of being constants. The hard infrastructure
    // ceilings live in lib/cartLimits.js and clamp every value on read
    // (resolveAbuseLimits) — an admin can loosen a limit, or disable one with
    // 0, but can never push it past the ceiling. Defaults reproduce the
    // recommended policy; pre-existing settings documents pick them up
    // automatically with no migration.
    abuseLimits: {
      maxOpenTickets: { type: Number, default: 3, min: 0 },
      maxPendingOrders: { type: Number, default: 3, min: 0 },
      orderCooldownSeconds: { type: Number, default: 60, min: 0 },
      maxOrdersPerDay: { type: Number, default: 10, min: 0 },
    },
    // Multi-currency presentment (lib/fx.js / lib/currency.js). Prices are
    // stored and computed in USD; these settings decide which extra
    // currencies customers may pay in and how the USD→currency rate is
    // shaped. markupPercent exists to absorb Stripe's settlement FX fee;
    // manualRates pins a currency to an admin-chosen rate regardless of the
    // feed. Keys are lowercase ISO codes. Defaults keep the store USD-only —
    // existing settings documents need no migration.
    currencyConfig: {
      enabledCurrencies: { type: [String], default: ['usd'] },
      markupPercent: { type: Map, of: Number, default: {} },
      manualRates: { type: Map, of: Number, default: {} },
    },
    // English variants of the customer-visible identity strings
    // (lib/localize.js overlay; Arabic-base fallback).
    en: {
      siteName: { type: String, default: '', trim: true },
      subtitle: { type: String, default: '', trim: true },
      footerText: { type: String, default: '' },
      responseTime: { type: String, default: '', trim: true },
    },
  },
  { timestamps: true }
);

// Single settings document for the whole site
siteSettingsSchema.statics.getSingleton = async function () {
  let settings = await this.findOne();
  if (!settings) settings = await this.create({});
  return settings;
};

// Shape served by the public GET /api/settings: everything the storefront
// needs, minus internal S3 bookkeeping
siteSettingsSchema.methods.toPublicJSON = function () {
  const obj = this.toObject({ versionKey: false });
  delete obj.logoGifKey;
  delete obj.backgroundImageKey;
  // Loyalty-tier thresholds are admin configuration, not storefront content
  delete obj.customerTiers;
  // Abuse thresholds are a security control: publishing them tells an attacker
  // exactly where the wall is. The storefront learns its own state from the
  // cart preview's blockers[], never from these numbers.
  delete obj.abuseLimits;
  // Markup/manual-rate details are business configuration; the storefront only
  // needs the servable currency list, which the settings route attaches as
  // `currencies` from lib/fx.js (enabled ∩ has-a-usable-rate).
  delete obj.currencyConfig;
  return obj;
};

export default mongoose.model('SiteSettings', siteSettingsSchema);
