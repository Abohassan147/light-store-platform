import mongoose from 'mongoose';

// Immutable admin audit trail. lib/adminAudit.js writes one row here for
// every audited admin action, alongside (not instead of) the existing Discord
// admin-actions embed — Discord alerts in real time, this collection answers
// "who changed what" months later.
//
// Immutability is a policy, not just a comment: there is deliberately NO TTL
// index, NO update endpoint and NO delete endpoint anywhere in the API.
// Retention is a manual, conscious database operation if ever needed.
const adminAuditLogSchema = new mongoose.Schema(
  {
    timestamp: { type: Date, required: true, default: Date.now },
    action: { type: String, required: true },
    // Acting admin: Discord-session admins carry actorUserId, legacy
    // email/password admins carry actorAdminId. actorName is denormalized so
    // the row survives account deletion.
    actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    actorName: { type: String, default: '' },
    actorDiscordId: { type: String, default: '' },
    targetType: { type: String, default: '' },
    targetId: { type: String, default: '' },
    targetLabel: { type: String, default: '' },
    // Mandatory human reason for sensitive actions (suspension, role change,
    // session revocation) — optional for routine catalog edits.
    reason: { type: String, default: '' },
    // Allow-listed, secret-redacted field diffs from lib/discordLog.js
    // safeDiff: [{ field, before, after }] as display strings.
    changes: [
      {
        _id: false,
        field: { type: String, default: '' },
        before: { type: String, default: '' },
        after: { type: String, default: '' },
      },
    ],
    result: { type: String, default: 'نجاح' },
    note: { type: String, default: '' },
    requestId: { type: String, default: '' },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
  },
  { timestamps: false }
);

adminAuditLogSchema.index({ timestamp: -1 });
adminAuditLogSchema.index({ actorUserId: 1, timestamp: -1 });
adminAuditLogSchema.index({ targetType: 1, targetId: 1, timestamp: -1 });
adminAuditLogSchema.index({ action: 1, timestamp: -1 });

export default mongoose.model('AdminAuditLog', adminAuditLogSchema);
