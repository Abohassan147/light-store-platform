import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    // Login providers. Both sparse-unique: a user has at least one of the two,
    // and the field must be ABSENT (not '') when unset — empty strings collide
    // under a sparse unique index. Never $set these to a falsy value.
    discordId: { type: String, unique: true, sparse: true },
    googleId: { type: String, unique: true, sparse: true },
    username: { type: String, default: '' },
    globalName: { type: String, default: '' },
    avatar: { type: String, default: '' },
    // Full avatar URL (Google). `avatar` above stays the Discord avatar HASH;
    // the client prefers avatarUrl when present.
    avatarUrl: { type: String, default: '' },
    email: { type: String, default: '' },
    emailVerified: { type: Boolean, default: false },
    role: { type: String, enum: ['customer', 'admin'], default: 'customer' },
    // Account moderation state (Monitoring Center). 'suspended' is temporary
    // and reversible; 'blocked' is the hard state. Both are enforced
    // server-side in middleware/auth.js via lib/sessionGuard.js — never by
    // the client. Reason/actor live in the immutable AdminAuditLog; the
    // snapshot here is only what the enforcement path needs.
    status: { type: String, enum: ['active', 'suspended', 'blocked'], default: 'active', index: true },
    statusReason: { type: String, default: '' },
    statusChangedAt: { type: Date, default: null },
    // Bumped by "revoke all sessions": every JWT carries the tokenVersion it
    // was issued with (tv claim), and lib/sessionGuard.js rejects tokens
    // whose tv is older — the only way to kill outstanding 7-day cookies.
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date },
    // Order-creation cooldown + double-submit guard, claimed atomically in
    // routes/orders.js. An in-memory Set can't do this job: it dies on restart
    // and doesn't span processes, while two tabs racing each other both need
    // to lose exactly once. null = never ordered (pre-existing users).
    lastOrderAt: { type: Date, default: null },
    // Saved presentment-currency choice (lib/currency.js resolution chain).
    // Empty = no preference; the cookie/store default decides.
    preferredCurrency: { type: String, default: '', trim: true, lowercase: true, maxlength: 3 },
    // Site-language choice, stamped at login and refreshed at order creation.
    // Drives the language of per-customer Discord notifications
    // (lib/discordI18n.js) — the in-site UI reads the URL/cookie instead.
    locale: { type: String, enum: ['ar', 'en'], default: 'ar' },
  },
  { timestamps: true }
);

export default mongoose.model('User', userSchema);
