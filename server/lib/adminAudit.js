import mongoose from 'mongoose';
import User from '../models/User.js';
import AdminAuditLog from '../models/AdminAuditLog.js';
import { safeDiff, logAdminAction } from './discordLog.js';

// Admin-panel audit trail → the admin-actions Discord log channel AND the
// immutable AdminAuditLog collection (Monitoring Center). Discord alerts in
// real time but keeps no queryable history and has a volume budget; the
// database row is the permanent record and is written first.
// Fail-safe by construction: auditAdmin never throws and never rejects, so
// call sites can fire-and-forget without affecting the admin response.

// Per-entity field allow-lists: only these fields are compared/reported, so
// a diff can never dump a whole MongoDB document (or noisy internals) into
// Discord. Secret-named fields are additionally redacted inside safeDiff.
export const AUDIT_FIELDS = {
  service: [
    'title', 'slug', 'category', 'price', 'priceAmount', 'priceType',
    'allowOnlinePayment', 'discount', 'deliveryTime', 'available', 'featured',
    'sortOrder', 'discordRoleId', 'autoCreateTicket', 'autoGrantRoleOnPayment',
    'image', 'imageAlt', 'shortDescription',
  ],
  category: ['name', 'slug', 'icon', 'visible', 'sortOrder'],
  coupon: [
    'code', 'description', 'type', 'value', 'maxDiscountAmount', 'minOrderAmount',
    'startsAt', 'endsAt', 'maxUses', 'maxUsesPerUser', 'active',
    'appliesToAllServices', 'services', 'allowWithServiceDiscount', 'deletedAt',
  ],
  order: ['status', 'paymentStatus', 'amount', 'currency', 'priceNote', 'pricingVersion', 'adminNotes', 'discordTicketUrl'],
  // Monitoring Center user-moderation actions. Deliberately narrow: the diff
  // may only ever show moderation state — never emails, IPs or identifiers.
  user: ['status', 'statusReason', 'role'],
  settings: [
    'siteName', 'subtitle', 'discordInviteUrl', 'discordTicketUrl', 'socialLinks',
    'footerText', 'maintenanceMode', 'supportEmail', 'whatsappNumber',
    'discordName', 'businessName', 'responseTime', 'logoGifUrl', 'customerTiers',
  ],
  portfolio: ['title', 'description', 'category', 'image', 'imageAlt', 'link', 'visible', 'sortOrder'],
  policy: ['title', 'version', 'isActive'],
  homepageAd: [
    'title', 'subtitle', 'badge', 'buttonText', 'buttonLink', 'placement',
    'sortOrder', 'isActive', 'startAt', 'endAt', 'imageAlt', 'background',
    'desktopImage', 'mobileImage',
  ],
};

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc);

// Resolves the acting admin from the authenticated request (set by
// requireAdmin). Every admin is a Discord-session User since the
// email/password login was removed; historical rows may still carry
// actorAdminId, which stays readable but is never written again.
export async function adminActor(req) {
  if (req._adminActor) return req._adminActor;
  let actor = { name: 'admin', discordId: '' };
  try {
    if (req.adminUserId) {
      const user = await User.findById(req.adminUserId).select('username globalName discordId');
      if (user) {
        actor = { name: user.globalName || user.username || 'admin', discordId: user.discordId || '' };
      }
    }
  } catch {
    // identity lookup failure must never block the audit line
  }
  req._adminActor = actor;
  return actor;
}

// Fire-safe audit entry. `entity` picks the AUDIT_FIELDS allow-list;
// before/after may be Mongoose docs or plain objects (or omitted for
// create/delete-style actions where a diff adds nothing).
export async function auditAdmin(req, {
  action,
  entity,
  entityType,
  entityLabel,
  entityId,
  before,
  after,
  result = 'نجاح',
  note,
  reason,
} = {}) {
  try {
    const actor = await adminActor(req);
    const fields = AUDIT_FIELDS[entity];
    const changes =
      before !== undefined || after !== undefined
        ? safeDiff(plain(before) || {}, plain(after) || {}, fields ? { fields } : {})
        : [];
    // Permanent record first (Discord is best-effort and volume-capped).
    // The same allow-listed, secret-redacted safeDiff feeds both sinks.
    // Skipped when Mongo is unreachable so the write is not buffered for 10s;
    // the Discord line below still records the action in that case.
    if (mongoose.connection.readyState === 1) {
      await AdminAuditLog.create({
        timestamp: new Date(),
        action: String(action || '').slice(0, 200),
        actorUserId: req.adminUserId || null,
        actorAdminId: req.adminId || null,
        actorName: actor.name,
        actorDiscordId: actor.discordId,
        targetType: String(entityType || entity || '').slice(0, 100),
        targetId: entityId ? String(entityId).slice(0, 100) : '',
        targetLabel: String(entityLabel || '').slice(0, 200),
        reason: String(reason || '').slice(0, 500),
        changes: (changes || []).map((c) => ({
          field: String(c.field ?? '').slice(0, 100),
          before: String(c.before ?? '').slice(0, 1000),
          after: String(c.after ?? '').slice(0, 1000),
        })),
        result,
        note: String(note || '').slice(0, 500),
        requestId: req.requestId || '',
        ip: String(req.ip || '').slice(0, 64),
        userAgent: String(req.headers?.['user-agent'] || '').slice(0, 300),
      }).catch((err) => console.warn('[admin-audit] db write failed:', err?.message));
    }
    await logAdminAction({
      actorName: actor.name,
      actorId: actor.discordId,
      action,
      entityType: entityType || entity || '',
      entityLabel,
      entityId,
      changes,
      result,
      note,
    });
  } catch (err) {
    console.warn('[admin-audit] failed:', err.message);
  }
}
