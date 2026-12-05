import mongoose from 'mongoose';

export const POLICY_KEYS = [
  'terms',
  'refund',
  'privacy',
  'acceptable-use',
  'support',
  'cookies',
];

const sitePolicySchema = new mongoose.Schema(
  {
    key: { type: String, enum: POLICY_KEYS, required: true, unique: true },
    title: { type: String, required: true },
    content: { type: String, required: true },
    version: { type: Number, default: 1 },
    isActive: { type: Boolean, default: true },
    // English variant (lib/localize.js overlay; Arabic-base fallback).
    // Historical note: the seeded base content is currently English legal
    // text — an admin can copy it here and author Arabic in the base fields,
    // in either order, without breaking anything.
    en: {
      title: { type: String, default: '', trim: true },
      content: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

export default mongoose.model('SitePolicy', sitePolicySchema);
