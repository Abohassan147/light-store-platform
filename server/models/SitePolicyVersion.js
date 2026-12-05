import mongoose from 'mongoose';
import { POLICY_KEYS } from './SitePolicy.js';

/* Immutable archive of superseded policy texts.

   Orders snapshot the version NUMBER of every policy the customer accepted
   (order.policyAcceptance) — but SitePolicy holds one document per key and
   every admin edit overwrites content in place. Without this archive, an
   order stamped "termsVersion: 3" becomes unprovable the moment v4 is saved:
   the version numbers would form an audit trail that cannot actually be
   honored. Every write path that bumps a policy version (admin PUT,
   seed-policies --update) must first copy the outgoing text here.

   Rows are only ever inserted — never updated or deleted. */

const sitePolicyVersionSchema = new mongoose.Schema(
  {
    key: { type: String, enum: POLICY_KEYS, required: true },
    version: { type: Number, required: true },
    title: { type: String, required: true },
    content: { type: String, required: true },
    // When this text STOPPED being the live version (the archive moment).
    supersededAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// One archived text per (key, version) — a re-archive of the same pair is a
// programming error and should throw rather than silently duplicate.
sitePolicyVersionSchema.index({ key: 1, version: 1 }, { unique: true });

export default mongoose.model('SitePolicyVersion', sitePolicyVersionSchema);
