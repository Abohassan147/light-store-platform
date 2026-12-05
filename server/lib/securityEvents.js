import mongoose from 'mongoose';
import SecurityEvent from '../models/SecurityEvent.js';
import { logSecurityEvent } from './discordLog.js';
import { securityEventExpiry } from './monitoringConfig.js';

// The one write path for security events: persist to MongoDB (authoritative,
// queryable, 90-day retention) AND forward to the existing Discord security
// channel (real-time alerting). Persistence happens FIRST and unconditionally
// — the Discord side has a hard volume budget (8 per 5 min in
// lib/discordLog.js) that silently drops floods, which is exactly when the
// permanent record matters most.
//
// Fail-safe by construction like every logger in this codebase: never throws,
// never rejects, so callers can fire-and-forget on hot paths.

// Identical events inside this window fold into one row (occurrences++)
// instead of letting a scanner write thousands of documents per minute.
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const DEDUPE_MAX_ENTRIES = 500;
const recent = new Map(); // fingerprint → { at, id }

export function _clearSecurityEventDedupe() {
  recent.clear();
}

function pruneRecent(now) {
  if (recent.size <= DEDUPE_MAX_ENTRIES) return;
  for (const [key, entry] of recent) {
    if (now - entry.at >= DEDUPE_WINDOW_MS) recent.delete(key);
  }
}

// severity levels: info | low | medium | high | critical (SECURITY_SEVERITIES)
export async function recordSecurityEvent({
  type,
  severity = 'low',
  userId = null,
  adminId = null,
  ip = '',
  route = '',
  requestId = '',
  description = '',
  discordId = '',
  metadata,
  forwardToDiscord = true,
} = {}) {
  if (!type) return null;
  // No live connection → skip the DB write entirely instead of handing the
  // document to Mongoose's buffer, which would hold it for 10s and then
  // reject. During a Mongo outage that turns every rejected request into a
  // pending promise; Discord still gets the alert below.
  if (mongoose.connection.readyState !== 1) {
    if (forwardToDiscord) {
      logSecurityEvent({ event: description || type, discordId, path: route }).catch(() => {});
    }
    return null;
  }
  try {
    const now = Date.now();
    const fingerprint = `${type}|${ip}|${route}`;
    const seen = recent.get(fingerprint);
    if (seen && now - seen.at < DEDUPE_WINDOW_MS) {
      // Same event, same source, same route within the window: bump the
      // counter on the existing row rather than inserting a duplicate.
      SecurityEvent.updateOne({ _id: seen.id }, { $inc: { occurrences: 1 } }).catch(() => {});
      return null;
    }

    const doc = await SecurityEvent.create({
      type,
      severity,
      timestamp: new Date(now),
      userId: userId || null,
      adminId: adminId || null,
      ip: String(ip || '').slice(0, 64),
      route: String(route || '').slice(0, 200),
      requestId: String(requestId || '').slice(0, 64),
      description: String(description || '').slice(0, 500),
      metadata,
      expiresAt: securityEventExpiry(now),
    });
    pruneRecent(now);
    recent.set(fingerprint, { at: now, id: doc._id });

    if (forwardToDiscord) {
      // Discord contract unchanged (lib/discordLog.js:959): event/detail/path
      // only — never the IP, user agent or any payload.
      logSecurityEvent({
        event: description || type,
        detail: severity === 'high' || severity === 'critical' ? `الخطورة: ${severity}` : undefined,
        discordId,
        path: route,
      }).catch(() => {});
    }
    return doc;
  } catch (err) {
    // A broken security log must never break the request that triggered it
    console.warn('[security-events] failed:', err?.message);
    return null;
  }
}
