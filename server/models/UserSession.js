import mongoose from 'mongoose';

// Session tracking for revocable logins. Before this model existed a stolen
// 7-day JWT could not be invalidated at all — logout only cleared the cookie.
// Every login now embeds a random session id (sid) in the JWT and stores ONLY
// its SHA-256 hash here: the database can recognize a presented token but a
// database leak cannot reconstruct a usable cookie. Raw JWTs and raw sids are
// never persisted anywhere.
//
// Revocation is enforced in middleware/auth.js through lib/sessionGuard.js
// with a short cache, so a revoked session dies within ~60s everywhere.
// Expired/revoked rows stay visible for SESSION_PURGE_DAYS (the Sessions tab
// deliberately shows "recently expired" sessions) and are then purged by the
// TTL index on purgeAt.
const userSessionSchema = new mongoose.Schema(
  {
    // Exactly one of the two is set: customer/Discord-admin sessions carry
    // user, legacy email/password admin sessions carry admin.
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    userType: { type: String, enum: ['user', 'admin'], default: 'user' },
    // sha256(sid) hex. The short prefix doubles as the display fingerprint.
    sidHash: { type: String, required: true, unique: true },
    provider: { type: String, default: '' }, // 'discord' | 'google' | 'password'
    createdAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    expiresAt: { type: Date, required: true },
    revoked: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: String, default: '' },
    // TTL anchor: expiresAt + SESSION_PURGE_DAYS, stamped at creation.
    purgeAt: { type: Date, required: true },
  },
  { timestamps: false }
);

userSessionSchema.index({ user: 1, lastSeenAt: -1 });
userSessionSchema.index({ lastSeenAt: -1 });
userSessionSchema.index({ expiresAt: 1 });
userSessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('UserSession', userSessionSchema);
