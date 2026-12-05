import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { botReady, getGuild } from '../lib/discordBot.js';
import { logAuthEvent } from '../lib/discordLog.js';
import { recordSecurityEvent } from '../lib/securityEvents.js';
import { validateUserAccess } from '../lib/sessionGuard.js';

// Auth model: there is ONE identity — the customer session cookie carrying
// { uid, type: 'user' }. Administrative privilege is not a separate login but
// a live Discord guild-role check on top of that same session (see
// requireAdmin). The email/password admin login and its Bearer token were
// removed on 2026-08-03; nothing in the app accepts an Authorization header
// for privilege any more.

// Arabic messages for the session-guard verdicts (lib/sessionGuard.js). The
// codes are stable machine codes the client error catalog translates.
const GUARD_MESSAGES = {
  account_suspended: 'حسابك موقوف مؤقتاً — تواصل مع الإدارة',
  account_blocked: 'تم حظر هذا الحساب — تواصل مع الإدارة',
  session_expired: 'انتهت الجلسة — سجّل الدخول مجدداً',
};

// One security event when a suspended/blocked account keeps trying (deduped
// inside recordSecurityEvent, so a polling tab can't flood the log).
function reportRestrictedAttempt(req, uid, code) {
  const type = code === 'account_blocked' ? 'blocked_user_attempt' : 'suspended_user_attempt';
  recordSecurityEvent({
    type,
    severity: 'medium',
    userId: uid,
    ip: req.ip || '',
    route: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 200),
    requestId: req.requestId,
    description:
      code === 'account_blocked' ? 'نشاط من حساب محظور' : 'محاولة استخدام من حساب موقوف',
  }).catch(() => {});
}

// Customer auth: httpOnly cookie set by the Discord OAuth callback.
// Now async: after the JWT verifies, lib/sessionGuard.js (60s cache) checks
// account status, tokenVersion (revoke-all) and per-session revocation.
export async function requireUser(req, res, next) {
  const token = req.cookies?.ls_user;

  if (!token) {
    return res.status(401).json({ message: 'سجّل الدخول عبر ديسكورد أولاً', code: 'auth_required' });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.type !== 'user' || !payload.uid) throw new Error('not a user token');
  } catch {
    return res
      .status(401)
      .json({ message: 'انتهت الجلسة — سجّل الدخول مجدداً', code: 'session_expired' });
  }

  const verdict = await validateUserAccess({ uid: payload.uid, sid: payload.sid, tv: payload.tv });
  if (!verdict.ok) {
    if (verdict.code === 'account_suspended' || verdict.code === 'account_blocked') {
      reportRestrictedAttempt(req, payload.uid, verdict.code);
    }
    return res
      .status(verdict.status || 401)
      .json({ message: GUARD_MESSAGES[verdict.code] || GUARD_MESSAGES.session_expired, code: verdict.code });
  }

  req.userId = payload.uid;
  req.sessionSid = payload.sid || '';
  next();
}

// Best-effort read of the customer id from the session cookie, for code that
// runs BEFORE requireUser — specifically the rate limiters in server.js, which
// are mounted at app level while requireUser lives inside the routers, so
// req.userId does not exist yet when a keyGenerator runs.
// Never responds, never throws: '' simply means "no usable session", and the
// caller falls back to the IP.
export function peekUserId(req) {
  const token = req.cookies?.ls_user;
  if (!token) return '';
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    return payload.type === 'user' && payload.uid ? String(payload.uid) : '';
  } catch {
    return '';
  }
}

// EMERGENCY access list. Documented purpose: recovering the panel when the
// Discord roles/bot are broken. It still requires a valid Discord OAuth
// session; it does NOT bypass authentication, only the live role check —
// every emergency use is loudly logged to the auth log.
export function adminDiscordIds() {
  return String(process.env.ADMIN_DISCORD_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

// Legacy check (DB role or env allowlist). Used ONLY as the fallback when the
// live Discord role check is unavailable (bot down/unconfigured).
export function isAdminUser(user) {
  if (!user) return false;
  return user.role === 'admin' || adminDiscordIds().includes(user.discordId);
}

export function staffRoleIds(env = process.env) {
  return {
    admin: String(env.DISCORD_ADMIN_ROLE_ID || '').trim(),
    manager: String(env.DISCORD_MANAGER_ROLE_ID || '').trim(),
    staff: String(env.DISCORD_STAFF_ROLE_ID || '').trim(),
  };
}

// Pure decision: what does a live Discord membership grant? Exported for
// unit tests. Levels: admin > manager > staff. Losing the role (or leaving
// the guild) denies immediately — a stale role:'admin' in MongoDB does NOT
// override this; only the documented emergency list does.
export function decideAdminAccess({
  memberFound = false,
  memberRoleIds = [],
  roles = staffRoleIds(),
  isEmergencyId = false,
} = {}) {
  const has = (id) => !!id && memberRoleIds.includes(id);
  if (memberFound && has(roles.admin)) return { allow: true, level: 'admin' };
  if (memberFound && has(roles.manager)) return { allow: true, level: 'manager' };
  if (isEmergencyId) {
    return {
      allow: true,
      level: 'emergency',
      reason: memberFound ? 'بدون رتبة إدارية — سُمح عبر قائمة الطوارئ' : 'خارج السيرفر — سُمح عبر قائمة الطوارئ',
    };
  }
  if (!memberFound) return { allow: false, level: null, reason: 'ليس عضواً في السيرفر' };
  if (memberFound && has(roles.staff)) {
    return { allow: false, level: 'staff', reason: 'رتبة Staff تدير التذاكر فقط — لا وصول للوحة الإدارة' };
  }
  return { allow: false, level: null, reason: 'لا يحمل رتبة Admin أو Manager' };
}

// Live member-role lookup with a short TTL cache: "every important admin
// request" re-checks Discord, but a burst of panel requests inside the TTL
// reuses one lookup instead of hammering the Discord API.
const ROLE_CACHE_TTL_MS = 60 * 1000;
const memberRoleCache = new Map(); // discordId → { at, memberFound, roleIds }

// Entries are only ever read within their TTL, so anything older is dead
// weight — swept whenever the map grows past this
const ROLE_CACHE_MAX_ENTRIES = 500;

export function _clearMemberRoleCache() {
  memberRoleCache.clear();
  accessLogged.clear();
}

function pruneRoleCache(now) {
  if (memberRoleCache.size <= ROLE_CACHE_MAX_ENTRIES) return;
  for (const [id, entry] of memberRoleCache) {
    if (now - entry.at >= ROLE_CACHE_TTL_MS) memberRoleCache.delete(id);
  }
}

/* Hard time budget for the live lookup. The two Discord REST calls below
   have no timeout of their own, and while the gateway is flapping (the bot
   reconnects several times a day) they can stall for many seconds — during
   which EVERY admin request sits behind this middleware and the whole panel
   freezes on a spinner. Three seconds is longer than any healthy lookup and
   far shorter than a hang. */
const LIVE_ROLE_TIMEOUT_MS = 3000;
/* On a timeout, a recently-expired cache entry beats blocking the panel or
   dropping to the legacy fallback — but only a RECENT one: a revoked admin
   must not ride a stale verdict for longer than this while Discord is slow. */
const ROLE_CACHE_STALE_MAX_MS = 10 * 60 * 1000;

async function liveMemberLookup(discordId) {
  try {
    const guild = await getGuild();
    if (!guild) return null; // bot became unavailable — caller falls back
    const member = await guild.members.fetch(discordId).catch(() => null);
    return member
      ? { at: Date.now(), memberFound: true, roleIds: [...member.roles.cache.keys()] }
      : { at: Date.now(), memberFound: false, roleIds: [] };
  } catch {
    return null;
  }
}

async function fetchMemberRoles(discordId) {
  // Guard: discord.js treats members.fetch(undefined) as "fetch EVERY guild
  // member". A Google-only user has no discordId — that's simply "not a
  // member", never a full-guild fetch.
  if (!discordId) return { at: Date.now(), memberFound: false, roleIds: [] };
  const cached = memberRoleCache.get(discordId);
  if (cached && Date.now() - cached.at < ROLE_CACHE_TTL_MS) return cached;

  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), LIVE_ROLE_TIMEOUT_MS);
    timer.unref?.();
  });
  let entry;
  try {
    entry = await Promise.race([liveMemberLookup(discordId), timedOut]);
  } finally {
    clearTimeout(timer);
  }

  if (entry === 'timeout' || entry === null) {
    // Slow/unavailable Discord: a recent stale entry keeps the panel usable;
    // otherwise null → the caller's documented legacy fallback.
    if (cached && Date.now() - cached.at < ROLE_CACHE_STALE_MAX_MS) return cached;
    return null;
  }
  pruneRoleCache(entry.at);
  memberRoleCache.set(discordId, entry);
  return entry;
}

// Admin-access notices describe a SESSION, not a cache window. The flag used
// to live inside the 60s role-cache entry, so every refresh re-armed it and an
// admin who simply kept the panel open produced one "دخول لوحة الإدارة" line
// per minute, forever. It now has its own long-lived window, and still fires
// immediately when the access LEVEL changes (e.g. a fall back to the
// emergency list) — that is a real event, not repetition.
const ACCESS_LOG_TTL_MS = 6 * 60 * 60 * 1000;
const accessLogged = new Map(); // discordId → { at, level }

export function shouldLogAdminAccess(discordId, level, now = Date.now()) {
  if (!discordId) return true;
  const previous = accessLogged.get(discordId);
  if (previous && previous.level === level && now - previous.at < ACCESS_LOG_TTL_MS) {
    return false;
  }
  if (accessLogged.size > ROLE_CACHE_MAX_ENTRIES) {
    for (const [id, entry] of accessLogged) {
      if (now - entry.at >= ACCESS_LOG_TTL_MS) accessLogged.delete(id);
    }
  }
  accessLogged.set(discordId, { at: now, level });
  return true;
}

// True when the live Discord role check can run at all
function liveRoleCheckAvailable() {
  return botReady() && !!staffRoleIds().admin;
}

async function resolveCookieUser(req) {
  const cookieToken = req.cookies?.ls_user;
  if (!cookieToken) return null;
  try {
    const payload = jwt.verify(cookieToken, process.env.JWT_SECRET);
    if (payload.type !== 'user' || !payload.uid) return null;
    const user = await User.findById(payload.uid).select('discordId role username globalName status');
    if (!user) return null;
    // Same guard as requireUser: a suspended/blocked/revoked session must not
    // reach the admin panel either. Returning null → 401 upstream.
    const verdict = await validateUserAccess({ uid: payload.uid, sid: payload.sid, tv: payload.tv });
    if (!verdict.ok) return null;
    req.sessionSid = payload.sid || '';
    return user;
  } catch {
    return null;
  }
}

const denySecurity = (req, user, reason) => {
  // Persisted (SecurityEvent collection) + forwarded to the Discord security
  // channel by lib/securityEvents.js. Same privacy contract as before for the
  // Discord side; the IP lands only in the database record.
  recordSecurityEvent({
    type: 'unauthorized_admin_access',
    severity: 'medium',
    userId: user?._id || null,
    ip: req.ip || '',
    route: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 200),
    requestId: req.requestId,
    description: `محاولة وصول لمسار إدارة بدون صلاحية — ${reason || ''}`.slice(0, 300),
    discordId: user?.discordId,
  }).catch(() => {});
};

// Admin gate for /api/admin/*. Two accepted identities:
//  1) Discord session whose member CURRENTLY holds the Admin or Manager role
//     in the guild (live check, 60s cache). Losing the role or leaving the
//     guild denies immediately — the stored MongoDB role alone is NOT enough
//     while the live check is available.
//  2) Emergency: ADMIN_DISCORD_IDS (documented break-glass list) — loudly
//     logged on every use.
// When the bot is down/unconfigured the live check is impossible; access
// falls back to the legacy DB-role/env-list rule so a Discord outage can
// never lock the panel. 401 = no session; 403 = session without access.
export async function requireAdmin(req, res, next) {
  // Discord session cookie — the ONLY accepted identity since the
  // email/password admin login was removed (2026-08-03). A Bearer token can
  // no longer grant admin access at all; any still held by a browser is
  // simply ignored.
  const user = await resolveCookieUser(req);
  if (!user) {
    return res.status(401).json({ message: 'غير مصرح — يرجى تسجيل الدخول' });
  }

  // Admin identity is a Discord role. A user with no linked Discord account
  // can never be an admin — deny BEFORE the fallback path so a stray
  // role:'admin' in the DB cannot elevate a Google-only account while the
  // bot is down.
  if (!user.discordId) {
    denySecurity(req, user, 'حساب بدون Discord مرتبط — صلاحيات الإدارة تتطلب رتبة Discord');
    return res.status(403).json({ message: 'ممنوع — هذه الصفحة للإدارة فقط' });
  }

  if (liveRoleCheckAvailable()) {
    const membership = await fetchMemberRoles(user.discordId);
    if (membership) {
      const verdict = decideAdminAccess({
        memberFound: membership.memberFound,
        memberRoleIds: membership.roleIds,
        roles: staffRoleIds(),
        isEmergencyId: adminDiscordIds().includes(user.discordId),
      });
      if (!verdict.allow) {
        denySecurity(req, user, verdict.reason);
        return res.status(403).json({ message: 'ممنوع — هذه الصفحة للإدارة فقط' });
      }
      // One auth-log line per admin session — not one per request, and not
      // one per 60s role-cache refresh
      if (shouldLogAdminAccess(user.discordId, verdict.level)) {
        logAuthEvent({
          event:
            verdict.level === 'emergency'
              ? '⚠️ دخول لوحة الإدارة عبر قائمة الطوارئ (ADMIN_DISCORD_IDS)'
              : 'دخول لوحة الإدارة (فحص رتبة Discord)',
          ok: true,
          username: user.globalName || user.username,
          discordId: user.discordId,
          role: verdict.level,
          reason: verdict.reason,
        }).catch(() => {});
      }
      req.adminUserId = user._id;
      req.adminLevel = verdict.level;
      return next();
    }
    // membership === null → live lookup failed mid-flight; fall back below
  }

  // Fallback (bot down/unconfigured): legacy DB-role/env-list rule
  if (!isAdminUser(user)) {
    denySecurity(req, user, 'رفض عبر القاعدة الاحتياطية (البوت غير متاح للفحص الحي)');
    return res.status(403).json({ message: 'ممنوع — هذه الصفحة للإدارة فقط' });
  }
  req.adminUserId = user._id;
  req.adminLevel = 'admin';
  return next();
}

// Ticket-transcript gate: Admin, Manager OR Staff (staff handle tickets but
// never get the rest of the panel). Same live-check + fallback discipline.
export async function requireTicketStaff(req, res, next) {
  // Discord session cookie only — see requireAdmin above.
  const user = await resolveCookieUser(req);
  if (!user) {
    return res.status(401).json({ message: 'غير مصرح — يرجى تسجيل الدخول' });
  }

  // Same rule as requireAdmin: staff identity is a Discord role, so an
  // account with no linked Discord can never pass — including the fallback.
  if (!user.discordId) {
    denySecurity(req, user, 'حساب بدون Discord مرتبط — رتب التذاكر تتطلب Discord');
    return res.status(403).json({ message: 'ممنوع — هذه الصفحة لفريق التذاكر والإدارة فقط' });
  }

  if (liveRoleCheckAvailable()) {
    const membership = await fetchMemberRoles(user.discordId);
    if (membership) {
      const roles = staffRoleIds();
      const verdict = decideAdminAccess({
        memberFound: membership.memberFound,
        memberRoleIds: membership.roleIds,
        roles,
        isEmergencyId: adminDiscordIds().includes(user.discordId),
      });
      const isStaff =
        membership.memberFound && !!roles.staff && membership.roleIds.includes(roles.staff);
      if (!verdict.allow && !isStaff) {
        denySecurity(req, user, verdict.reason || 'لا يحمل رتبة تذاكر');
        return res.status(403).json({ message: 'ممنوع — هذه الصفحة لفريق التذاكر والإدارة فقط' });
      }
      req.adminUserId = user._id;
      req.adminLevel = verdict.allow ? verdict.level : 'staff';
      return next();
    }
  }

  // Fallback: staff identity can't be verified without the bot — admins only
  if (!isAdminUser(user)) {
    denySecurity(req, user, 'رفض عبر القاعدة الاحتياطية (لا يمكن التحقق من رتبة Staff بدون البوت)');
    return res.status(403).json({ message: 'ممنوع — هذه الصفحة لفريق التذاكر والإدارة فقط' });
  }
  req.adminUserId = user._id;
  req.adminLevel = 'admin';
  return next();
}

// ---- Super-admin tier (Monitoring & Control Center) ----
// requireAdmin already computes req.adminLevel from the LIVE Discord role
// check: 'admin' (Admin role), 'manager' (Manager role), 'emergency'
// (ADMIN_DISCORD_IDS break-glass list).
// Until now nothing downstream distinguished them; the Monitoring Center
// does: managers get read access with masked personal data, while
// destructive actions (suspension, role changes, session revocation) and
// sensitive views (full IPs, system internals, audit trail) require the
// super-admin tier below. Pure helper exported for unit tests.
export function isSuperAdminLevel(level) {
  return level === 'admin' || level === 'emergency';
}

// Mount AFTER requireAdmin (it relies on req.adminLevel being set).
export function requireSuperAdmin(req, res, next) {
  if (isSuperAdminLevel(req.adminLevel)) return next();
  recordSecurityEvent({
    type: 'unauthorized_admin_access',
    severity: 'medium',
    userId: req.adminUserId || null,
    adminId: req.adminId || null,
    ip: req.ip || '',
    route: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 200),
    requestId: req.requestId,
    description: 'محاولة تنفيذ عملية تتطلب صلاحية المشرف الأعلى (رتبة Admin) برتبة أقل',
  }).catch(() => {});
  return res
    .status(403)
    .json({ message: 'هذه العملية تتطلب صلاحية المشرف الأعلى (رتبة Admin في Discord)', code: 'super_admin_required' });
}
