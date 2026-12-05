import mongoose from 'mongoose';

// Persistent security trail behind the Monitoring Center's "أحداث الأمان" tab.
// The Discord security channel keeps its real-time alerting job, but it is
// hard-capped at 8 messages per 5 minutes (lib/discordLog.js VOLUME_RULES) and
// keeps no queryable history — this collection is the authoritative record,
// written BEFORE the Discord budget gate (lib/securityEvents.js).

export const SECURITY_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];

// Known event types (open set — new callers may add types without a schema
// change; the enum is intentionally NOT enforced so a missed constant never
// drops an event). Exported so the routes/UI can offer a stable filter list.
export const SECURITY_EVENT_TYPES = [
  'failed_admin_login',
  'oauth_login_failed',
  'suspended_user_attempt',
  'blocked_user_attempt',
  'session_revoked_use',
  'rate_limited',
  'unauthorized_admin_access',
  'invalid_token',
  'sensitive_path_probe',
  'repeated_404_scan',
  'stripe_signature_invalid',
  'server_error',
  'account_status_changed',
  'role_changed',
  'sessions_revoked',
];

const securityEventSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    severity: { type: String, enum: SECURITY_SEVERITIES, default: 'low' },
    timestamp: { type: Date, required: true, default: Date.now },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    ip: { type: String, default: '' },
    route: { type: String, default: '' },
    requestId: { type: String, default: '' },
    // Human-readable Arabic description. Contract inherited from
    // lib/discordLog.js: never tokens, secrets, passwords or request bodies.
    description: { type: String, default: '' },
    // How many identical events were folded into this row by the short
    // dedupe window in lib/securityEvents.js (1 = no folding).
    occurrences: { type: Number, default: 1 },
    reviewed: { type: Boolean, default: false },
    reviewedBy: { type: String, default: '' },
    reviewedAt: { type: Date, default: null },
    internalNote: { type: String, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: undefined },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false }
);

securityEventSchema.index({ timestamp: -1 });
securityEventSchema.index({ severity: 1, timestamp: -1 });
securityEventSchema.index({ type: 1, timestamp: -1 });
securityEventSchema.index({ reviewed: 1, timestamp: -1 });
securityEventSchema.index({ userId: 1, timestamp: -1 });
securityEventSchema.index({ requestId: 1 });
securityEventSchema.index({ ip: 1, timestamp: -1 });
securityEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('SecurityEvent', securityEventSchema);
