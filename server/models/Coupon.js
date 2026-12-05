import mongoose from 'mongoose';

// Discount codes managed from the admin panel. Orders snapshot the coupon
// (code/type/value/discountAmount) at creation time, so deleting or editing
// a coupon never breaks the history of orders that used it.
const couponSchema = new mongoose.Schema(
  {
    // Stored uppercase so lookups are case-insensitive by normalization
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    description: { type: String, default: '', trim: true },
    type: { type: String, enum: ['percent', 'amount'], required: true },
    // percent: 1-100 · amount: whole currency units (same unit as priceAmount)
    value: { type: Number, required: true, min: 0.01 },
    // Cap for percent coupons (0 = no cap). Ignored for amount coupons.
    maxDiscountAmount: { type: Number, default: 0, min: 0 },
    // Minimum ORIGINAL service price required to use the coupon (0 = none)
    minOrderAmount: { type: Number, default: 0, min: 0 },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    // 0 = unlimited. Limits are enforced against pending+paid orders
    // (reservations), while usedCount below only counts confirmed payments.
    maxUses: { type: Number, default: 0, min: 0 },
    maxUsesPerUser: { type: Number, default: 0, min: 0 },
    // Confirmed uses only — incremented idempotently by the Stripe webhook
    usedCount: { type: Number, default: 0, min: 0 },
    active: { type: Boolean, default: true },
    appliesToAllServices: { type: Boolean, default: true },
    services: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Service' }],
    // Stacking with a direct service discount is opt-in per coupon;
    // default OFF → the better single deal wins for the customer
    allowWithServiceDiscount: { type: Boolean, default: false },
    // Soft delete: coupons referenced by past orders are never hard-deleted.
    // The code gets a -DELETED- suffix so it can be reused for a new coupon.
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

couponSchema.index({ deletedAt: 1, active: 1 });

// Normalizes user input the same way the schema stores codes
couponSchema.statics.normalizeCode = (code) =>
  String(code || '').trim().toUpperCase().slice(0, 50);

export default mongoose.model('Coupon', couponSchema);
