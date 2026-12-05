import crypto from 'crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';
import UserSession from '../models/UserSession.js';
import { SESSION_PURGE_DAYS, DAY_MS } from './monitoringConfig.js';

// Mongo down → answer immediately instead of letting Mongoose buffer the
// query for 10s. This guard sits on the authenticated request path, so a
// database outage must degrade it to "no extra checks", not to a 10-second
// stall on every request. Authentication (the JWT) still holds.
const dbUp = () => mongoose.connection.readyState === 1;

// Session lifecycle + per-request enforcement for revocable logins.
//
// The JWT itself stays the source of authentication (nothing here replaces
// jwt.verify) — this layer answers the questions a stateless JWT cannot:
//   - has this account been suspended/blocked since the token was issued?
//   - has this specific session been revoked (sid claim)?
//   - has "revoke all sessions" bumped the account's tokenVersion (tv claim)?
//
// Enforcement uses a short TTL cache, the same trade-off as the 60s Discord
// role cache in middleware/auth.js: one DB read per user per minute instead
// of one per request, and a revocation/suspension lands within ~60s.
//
// Tokens issued BEFORE this feature carry no sid/tv claims. They validate as
// tv=0 with no session record, so existing logins keep working through the
// 7-day rollover — but status checks and revoke-all (tokenVersion) apply to
// them immediately, which is the security property that matters.

// Must match the '7d' JWT expiry + cookie maxAge in routes/auth.js.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const hashSid = (sid) => crypto.createHash('sha256').update(String(sid)).digest('hex');

// Short display fingerprint — what admins see instead of any real identifier
export const sessionFingerprint = (sidHash) => String(sidHash || '').slice(0, 8);

const GUARD_CACHE_TTL_MS = 60 * 1000;
const GUARD_CACHE_MAX_ENTRIES = 1000;
const guardCache = new Map(); // `${uid}|${sid}` → { at, verdict }

// lastSeenAt writes are throttled: a polling page must not turn every
// request into a session UPDATE.
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const LAST_TOUCHED_MAX_ENTRIES = 5000;
const lastTouched = new Map(); // sidHash → ms

export function _clearSessionGuardCache() {
  guardCache.clear();
  lastTouched.clear();
}

// Test probe for the memory bounds. Both maps grow with traffic, so their
// ceilings are part of the contract, not an implementation detail.
export function _guardCacheSizes() {
  return {
    guardCache: guardCache.size,
    guardCacheMax: GUARD_CACHE_MAX_ENTRIES,
    lastTouched: lastTouched.size,
    lastTouchedMax: LAST_TOUCHED_MAX_ENTRIES,
  };
}

function pruneGuardCache(now) {
  if (guardCache.size <= GUARD_CACHE_MAX_ENTRIES) return;
  for (const [key, entry] of guardCache) {
    if (now - entry.at >= GUARD_CACHE_TTL_MS) guardCache.delete(key);
  }
  // Sweeping only EXPIRED entries cannot bound the map when more than
  // GUARD_CACHE_MAX_ENTRIES are live inside one TTL window. Dropping the rest
  // costs one re-validation per affected session — far cheaper than growing
  // without a ceiling.
  if (guardCache.size > GUARD_CACHE_MAX_ENTRIES) guardCache.clear();
}

// Creates the session record for a fresh login and returns the raw sid to
// embed in the JWT. Only the SHA-256 hash is stored. Fail-open on a DB
// hiccup: login must not depend on the tracking table, and revoke-all via
// tokenVersion still covers a session whose record failed to write.
export async function createSession({
  userId = null,
  adminId = null,
  userType = 'user',
  provider = '',
  ip = '',
  userAgent = '',
} = {}) {
  const sid = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  if (!dbUp()) return sid; // login proceeds; revoke-all still covers this token
  try {
    await UserSession.create({
      user: userId || null,
      admin: adminId || null,
      userType,
      sidHash: hashSid(sid),
      provider,
      createdAt: new Date(now),
      lastSeenAt: new Date(now),
      ip: String(ip || '').slice(0, 64),
      userAgent: String(userAgent || '').slice(0, 300),
      expiresAt: new Date(now + SESSION_TTL_MS),
      purgeAt: new Date(now + SESSION_TTL_MS + SESSION_PURGE_DAYS * DAY_MS),
    });
  } catch (err) {
    console.warn('[session-guard] session record failed:', err?.message);
  }
  return sid;
}

/* An entry older than TOUCH_INTERVAL_MS has already stopped suppressing
   anything — the next touch for that session writes regardless — so it is
   pure dead weight. Without this the map kept one entry per session ever
   seen, forever: a slow but genuinely unbounded leak that only PM2 restarts
   were hiding. Swept on the same "grew past the cap" trigger as
   pruneGuardCache, so the common path stays a single Map.set. */
function pruneLastTouched(now) {
  if (lastTouched.size <= LAST_TOUCHED_MAX_ENTRIES) return;
  for (const [hash, at] of lastTouched) {
    if (now - at >= TOUCH_INTERVAL_MS) lastTouched.delete(hash);
  }
  // Still oversized means thousands of genuinely active sessions inside one
  // interval. Drop the whole map rather than grow without bound: the only
  // cost is one extra lastSeenAt write per session.
  if (lastTouched.size > LAST_TOUCHED_MAX_ENTRIES) lastTouched.clear();
}

function touchSession(sidHash, now) {
  const last = lastTouched.get(sidHash) || 0;
  if (now - last < TOUCH_INTERVAL_MS) return;
  pruneLastTouched(now);
  lastTouched.set(sidHash, now);
  UserSession.updateOne({ sidHash }, { $set: { lastSeenAt: new Date(now) } }).catch(() => {});
}

// Per-request verdict for a verified user-token payload ({ uid, sid?, tv? }).
// Returns { ok: true } or { ok: false, code, status } where code is a stable
// machine code the client error catalog knows.
export async function validateUserAccess({ uid, sid = '', tv = 0 } = {}) {
  if (!uid) return { ok: false, code: 'session_expired', status: 401 };
  if (!dbUp()) return { ok: true }; // fail open — see dbUp() above
  const now = Date.now();
  // tv belongs in the key: two tokens for the same account can carry
  // different tokenVersions (an old one from before a revoke-all, and the
  // fresh one from the re-login). Keyed on uid+sid alone they would share a
  // cache entry, and the stale "revoked" verdict would lock the user out of
  // their new session for the rest of the TTL.
  const cacheKey = `${uid}|${sid || ''}|${Number(tv || 0)}`;
  const cached = guardCache.get(cacheKey);
  if (cached && now - cached.at < GUARD_CACHE_TTL_MS) {
    if (cached.verdict.ok && cached.sidHash) touchSession(cached.sidHash, now);
    return cached.verdict;
  }

  let verdict = { ok: true };
  let sidHash = '';
  try {
    const user = await User.findById(uid).select('status tokenVersion');
    if (!user) {
      verdict = { ok: false, code: 'session_expired', status: 401 };
    } else if (user.status === 'blocked') {
      verdict = { ok: false, code: 'account_blocked', status: 403 };
    } else if (user.status === 'suspended') {
      verdict = { ok: false, code: 'account_suspended', status: 403 };
    } else if ((user.tokenVersion || 0) > Number(tv || 0)) {
      // "Revoke all sessions" bumped the version after this token was issued
      verdict = { ok: false, code: 'session_expired', status: 401 };
    } else if (sid) {
      sidHash = hashSid(sid);
      const session = await UserSession.findOne({ sidHash }).select('revoked');
      if (session?.revoked) {
        verdict = { ok: false, code: 'session_expired', status: 401 };
      }
    }
  } catch (err) {
    // DB trouble: fail open for availability — authentication (JWT) already
    // passed, and a guard outage must not take the whole store down with it.
    console.warn('[session-guard] validate failed:', err?.message);
    return { ok: true };
  }

  pruneGuardCache(now);
  guardCache.set(cacheKey, { at: now, verdict, sidHash });
  if (verdict.ok && sidHash) touchSession(sidHash, now);
  return verdict;
}

// Legacy email/password admin tokens carry no user document, so the only
// revocable claim is the sid. Same cache, keyed under 'a|'.
export async function validateAdminSession(sid = '') {
  if (!sid) return { ok: true }; // pre-feature token — expires on its own
  if (!dbUp()) return { ok: true };
  const now = Date.now();
  const cacheKey = `a|${sid}`;
  const cached = guardCache.get(cacheKey);
  if (cached && now - cached.at < GUARD_CACHE_TTL_MS) return cached.verdict;
  let verdict = { ok: true };
  let sidHash = '';
  try {
    sidHash = hashSid(sid);
    const session = await UserSession.findOne({ sidHash }).select('revoked');
    if (session?.revoked) verdict = { ok: false, code: 'session_expired', status: 401 };
  } catch (err) {
    console.warn('[session-guard] admin validate failed:', err?.message);
    return { ok: true };
  }
  pruneGuardCache(now);
  guardCache.set(cacheKey, { at: now, verdict, sidHash });
  if (verdict.ok && sidHash) touchSession(sidHash, now);
  return verdict;
}

// Revoke ONE session (Sessions tab / user drawer). Enforcement lands within
// the guard-cache TTL. Returns the session doc, or null when there is no such
// session.
//
// `revoked: false` in the filter is the guarding condition, so this is a single
// atomic transition like every other state change in the codebase (see the
// concurrency rule in the project notes) and like revokeSessionBySid right below.
// It used to be findById → mutate → save(), which is a read-then-write: two
// admins revoking the same session raced, and the loser overwrote the winner's
// revokedAt/revokedBy, so the audit trail credited the wrong person at the
// wrong time. The filter now makes exactly one of them the revoker.
export async function revokeSessionById(sessionId, revokedBy = '') {
  const revoked = await UserSession.findOneAndUpdate(
    { _id: sessionId, revoked: false },
    {
      $set: {
        revoked: true,
        revokedAt: new Date(),
        revokedBy: String(revokedBy || '').slice(0, 100),
      },
    },
    { new: true }
  );
  if (revoked) {
    guardCache.clear(); // cheap and rare — correctness over micro-optimization
    return revoked;
  }
  // We did not win the transition: either the session is already revoked (the
  // caller still wants the doc, and this stays idempotent) or it never existed.
  return UserSession.findById(sessionId);
}

// Logout: mark the leaving session revoked so the Sessions tab reflects
// reality. Best-effort — logout already cleared the cookie.
export async function revokeSessionBySid(sid, revokedBy = 'logout') {
  if (!sid || !dbUp()) return;
  try {
    await UserSession.updateOne(
      { sidHash: hashSid(sid), revoked: false },
      { $set: { revoked: true, revokedAt: new Date(), revokedBy } }
    );
    guardCache.delete(`a|${sid}`);
  } catch (err) {
    console.warn('[session-guard] logout revoke failed:', err?.message);
  }
}

// Revoke EVERY session of one user: mark the records AND bump tokenVersion so
// even tokens without a session record (pre-feature logins) die too.
export async function revokeAllSessionsForUser(userId, revokedBy = '') {
  const [result] = await Promise.all([
    UserSession.updateMany(
      { user: userId, revoked: false },
      {
        $set: {
          revoked: true,
          revokedAt: new Date(),
          revokedBy: String(revokedBy || '').slice(0, 100),
        },
      }
    ),
    User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } }),
  ]);
  guardCache.clear();
  return result.modifiedCount || 0;
}
