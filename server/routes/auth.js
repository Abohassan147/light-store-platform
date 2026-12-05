import { Router } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { adminDiscordIds, isAdminUser, peekUserId } from '../middleware/auth.js';
import { logAuthEvent } from '../lib/discordLog.js';
import { recordSecurityEvent } from '../lib/securityEvents.js';
import { createSession, revokeSessionBySid, validateUserAccess } from '../lib/sessionGuard.js';
import { safeReturnTo } from '../lib/safeRedirect.js';
import {
  decideGoogleCallback,
  googleLoginSet,
  googleInsertDefaults,
  googleLinkSet,
} from '../lib/googleAuth.js';

const router = Router();

const DISCORD_API = 'https://discord.com/api';
const isProd = process.env.NODE_ENV === 'production';

const clientHome = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');

const discordRedirectUri = () =>
  process.env.DISCORD_REDIRECT_URI ||
  `${(process.env.SERVER_URL || 'http://localhost:5000').replace(/\/$/, '')}/api/auth/discord/callback`;

const googleRedirectUri = () =>
  process.env.GOOGLE_REDIRECT_URI ||
  `${(process.env.SERVER_URL || 'http://localhost:5000').replace(/\/$/, '')}/api/auth/google/callback`;

// Shared by both providers: returnTo must be a local path (no open redirects),
// and mode=link marks "attach this provider to the current session" instead of
// a fresh login.
function oauthStart(req, res, provider) {
  // safeReturnTo replaces an inline startsWith('/') && !startsWith('//') check
  // that a backslash walked straight through — see lib/safeRedirect.js for why
  // that shape of check is not enough and what a URL parser really separates on.
  const returnTo = safeReturnTo(req.query.returnTo);
  const link = req.query.mode === 'link';
  const nonce = crypto.randomBytes(16).toString('hex');
  res.cookie('ls_oauth', JSON.stringify({ n: nonce, r: returnTo, p: provider, link }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 10 * 60 * 1000,
  });
  return { returnTo, link, nonce };
}

const userCookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: isProd,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

/* The email/password admin login was REMOVED on 2026-08-03.
   It was the panel's weakest entry point: a single shared password, no
   lockout, and a bearer token that granted the highest privilege level in the
   app. On 2026-08-02 it took 31 failed attempts plus 64 rate-limited ones from
   a scanner in eleven minutes — none succeeded, but the surface had no reason
   to exist: every real administrator signs in with Discord, where access is a
   live guild-role check that can be revoked centrally and instantly.
   ADMIN_DISCORD_IDS remains the documented break-glass path when the bot is
   down. Requests to this route now fall through to the 404 handler. */

// GET /api/auth/discord — start Discord OAuth (customers)
router.get('/discord', (req, res) => {
  const { DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET } = process.env;
  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return res
      .status(503)
      .json({ message: 'تسجيل الدخول عبر ديسكورد غير مهيأ بعد — تواصل مع الإدارة' });
  }

  const { nonce } = oauthStart(req, res, 'discord');

  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: discordRedirectUri(),
    response_type: 'code',
    scope: 'identify email',
    state: nonce,
  });
  res.redirect(`${DISCORD_API}/oauth2/authorize?${params}`);
});

// GET /api/auth/discord/callback — exchange code, upsert user, set session cookie
router.get('/discord/callback', async (req, res) => {
  // Reason strings are static descriptions — never tokens, codes or secrets
  const failed = (reason) => {
    logAuthEvent({
      event: 'فشل تسجيل الدخول عبر Discord OAuth',
      ok: false,
      reason: reason || 'سبب غير معروف',
    }).catch(() => {});
    return res.redirect(`${clientHome()}/?login=failed`);
  };
  try {
    const { code, state } = req.query;
    const raw = req.cookies?.ls_oauth;
    res.clearCookie('ls_oauth');

    let saved = null;
    try {
      saved = raw ? JSON.parse(raw) : null;
    } catch {
      saved = null;
    }
    if (!code || !saved || !state || saved.n !== state || (saved.p && saved.p !== 'discord')) {
      return failed('state/nonce غير صالح أو مفقود (احتمال CSRF أو انتهاء كوكي الجلسة المؤقتة)');
    }

    // The Discord access token is used once, server-side only, and never stored
    const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: discordRedirectUri(),
      }),
    });
    if (!tokenRes.ok) {
      return failed('فشل تبادل الكود مع Discord (تحقق من Client Secret وRedirect URI)');
    }
    const tokenData = await tokenRes.json();

    const userRes = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userRes.ok) return failed('فشل تحميل بيانات المستخدم من Discord');
    const du = await userRes.json();
    if (!du?.id) return failed('حساب Discord غير صالح — لا يوجد معرف مستخدم');

    // Link mode: attach Discord to the CURRENT session (a Google-first
    // account) instead of logging in. The session is read from ls_user at
    // callback time — never from anything stashed in the oauth cookie.
    if (saved.link) {
      const accountUrl = `${clientHome()}/account?link=`;
      const uid = peekUserId(req);
      if (!uid) return res.redirect(`${accountUrl}discord_failed`);
      const owner = await User.findOne({ discordId: du.id }).select('_id');
      if (owner && String(owner._id) !== uid) {
        return res.redirect(`${accountUrl}discord_taken`);
      }
      const user = await User.findById(uid);
      if (!user) return res.redirect(`${accountUrl}discord_failed`);
      const set = { discordId: du.id, avatar: du.avatar || '' };
      if (!user.username && du.username) set.username = du.username;
      if (!user.globalName && du.global_name) set.globalName = du.global_name;
      if (!user.email && du.email) set.email = du.email;
      if (du.verified) set.emailVerified = true;
      await User.updateOne({ _id: user._id }, { $set: set });
      logAuthEvent({
        event: 'ربط حساب Discord بحساب موجود',
        ok: true,
        username: user.globalName || user.username,
        discordId: du.id,
      }).catch(() => {});
      return res.redirect(`${accountUrl}discord_ok`);
    }

    const updates = {
      username: du.username || '',
      globalName: du.global_name || '',
      avatar: du.avatar || '',
      email: du.email || '',
      emailVerified: !!du.verified,
      lastLoginAt: new Date(),
      // Site language at login time — drives per-customer Discord messages
      locale: req.locale === 'en' ? 'en' : 'ar',
    };
    // Bootstrap admins: an ID listed in ADMIN_DISCORD_IDS is promoted (and
    // persisted) on login. Removal from the list never demotes an existing
    // admin automatically — change user.role in the DB for that.
    if (adminDiscordIds().includes(du.id)) updates.role = 'admin';

    const user = await User.findOneAndUpdate(
      { discordId: du.id },
      { $set: updates },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    // Moderated accounts cannot open a new session. Enforced here (not only
    // in requireUser) so a blocked user never even receives a cookie.
    if (user.status === 'suspended' || user.status === 'blocked') {
      recordSecurityEvent({
        type: user.status === 'blocked' ? 'blocked_user_attempt' : 'suspended_user_attempt',
        severity: 'medium',
        userId: user._id,
        ip: req.ip || '',
        route: 'GET /api/auth/discord/callback',
        requestId: req.requestId,
        description: `محاولة تسجيل دخول لحساب ${user.status === 'blocked' ? 'محظور' : 'موقوف'} عبر Discord`,
        discordId: user.discordId,
      }).catch(() => {});
      return failed(user.status === 'blocked' ? 'حساب محظور' : 'حساب موقوف مؤقتاً');
    }

    const sid = await createSession({
      userId: user._id,
      provider: 'discord',
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    const token = jwt.sign(
      { uid: user._id, type: 'user', sid, tv: user.tokenVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.cookie('ls_user', token, userCookieOptions);
    // Re-validated on the way out: the ls_oauth cookie is httpOnly but not
    // signed, so the value coming back is not necessarily the one we wrote.
    res.redirect(`${clientHome()}${safeReturnTo(saved.r)}`);
    logAuthEvent({
      event: 'تسجيل دخول عبر Discord OAuth',
      ok: true,
      username: user.globalName || user.username,
      discordId: user.discordId,
      role: isAdminUser(user) ? 'admin' : 'customer',
    }).catch(() => {});
  } catch (err) {
    console.error('Discord OAuth callback failed:', err.message);
    return failed('خطأ داخلي أثناء إتمام OAuth');
  }
});

// GET /api/auth/google — start Google OAuth (customers). Mirrors the Discord
// flow: same nonce cookie, same returnTo validation, same mode=link support.
router.get('/google', (req, res) => {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return res
      .status(503)
      .json({ message: 'تسجيل الدخول عبر Google غير مهيأ بعد — تواصل مع الإدارة' });
  }

  const { nonce } = oauthStart(req, res, 'google');

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state: nonce,
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

// GET /api/auth/google/callback — exchange code, upsert/link user, set cookie
router.get('/google/callback', async (req, res) => {
  const failed = (reason) => {
    logAuthEvent({
      event: 'فشل تسجيل الدخول عبر Google OAuth',
      ok: false,
      reason: reason || 'سبب غير معروف',
    }).catch(() => {});
    return res.redirect(`${clientHome()}/?login=failed`);
  };
  try {
    const { code, state } = req.query;
    const raw = req.cookies?.ls_oauth;
    res.clearCookie('ls_oauth');

    let saved = null;
    try {
      saved = raw ? JSON.parse(raw) : null;
    } catch {
      saved = null;
    }
    if (!code || !saved || !state || saved.n !== state || saved.p !== 'google') {
      return failed('state/nonce غير صالح أو مفقود (احتمال CSRF أو انتهاء كوكي الجلسة المؤقتة)');
    }

    // The Google access token is used once, server-side only, and never stored
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: googleRedirectUri(),
      }),
    });
    if (!tokenRes.ok) {
      return failed('فشل تبادل الكود مع Google (تحقق من Client Secret وRedirect URI)');
    }
    const tokenData = await tokenRes.json();

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userRes.ok) return failed('فشل تحميل بيانات المستخدم من Google');
    const gu = await userRes.json();

    const linkMode = !!saved.link;
    const sessionUserId = linkMode ? peekUserId(req) : null;
    const owner = gu?.sub ? await User.findOne({ googleId: gu.sub }).select('_id') : null;
    const decision = decideGoogleCallback({
      profile: gu,
      linkMode,
      sessionUserId: sessionUserId || null,
      ownerUserId: owner?._id || null,
    });

    const accountUrl = `${clientHome()}/account?link=`;
    if (decision.action === 'fail') return failed(decision.reason);
    if (decision.action === 'link-fail') return res.redirect(`${accountUrl}google_failed`);
    if (decision.action === 'link-taken') return res.redirect(`${accountUrl}google_taken`);
    if (decision.action === 'link-already') return res.redirect(`${accountUrl}google_ok`);
    if (decision.action === 'link') {
      const user = await User.findById(sessionUserId);
      if (!user) return res.redirect(`${accountUrl}google_failed`);
      await User.updateOne({ _id: user._id }, { $set: googleLinkSet(gu, user) });
      logAuthEvent({
        event: 'ربط حساب Google بحساب موجود',
        ok: true,
        username: user.globalName || user.username,
        discordId: user.discordId,
      }).catch(() => {});
      return res.redirect(`${accountUrl}google_ok`);
    }

    // Login mode. Upsert on googleId only — never touches discordId, and no
    // env-list admin promotion exists for Google (admin = Discord roles).
    const user = await User.findOneAndUpdate(
      { googleId: gu.sub },
      { $set: googleLoginSet(gu), $setOnInsert: googleInsertDefaults(gu) },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    // Same moderation gate as the Discord callback
    if (user.status === 'suspended' || user.status === 'blocked') {
      recordSecurityEvent({
        type: user.status === 'blocked' ? 'blocked_user_attempt' : 'suspended_user_attempt',
        severity: 'medium',
        userId: user._id,
        ip: req.ip || '',
        route: 'GET /api/auth/google/callback',
        requestId: req.requestId,
        description: `محاولة تسجيل دخول لحساب ${user.status === 'blocked' ? 'محظور' : 'موقوف'} عبر Google`,
      }).catch(() => {});
      return failed(user.status === 'blocked' ? 'حساب محظور' : 'حساب موقوف مؤقتاً');
    }

    const sid = await createSession({
      userId: user._id,
      provider: 'google',
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    const token = jwt.sign(
      { uid: user._id, type: 'user', sid, tv: user.tokenVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.cookie('ls_user', token, userCookieOptions);
    // Re-validated on the way out: the ls_oauth cookie is httpOnly but not
    // signed, so the value coming back is not necessarily the one we wrote.
    res.redirect(`${clientHome()}${safeReturnTo(saved.r)}`);
    logAuthEvent({
      event: 'تسجيل دخول عبر Google OAuth',
      ok: true,
      username: user.globalName || user.username,
      role: 'customer',
    }).catch(() => {});
  } catch (err) {
    console.error('Google OAuth callback failed:', err.message);
    return failed('خطأ داخلي أثناء إتمام OAuth');
  }
});

// GET /api/auth/me — current customer, or null when not logged in.
// Returns 200 with null (not 401) for anonymous visitors: every public page
// asks this on load, and an unanswered "who am I" is a normal state, not an
// error to paint red in the browser console.
router.get('/me', async (req, res, next) => {
  try {
    const token = req.cookies?.ls_user;
    if (!token) return res.json(null);

    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.json(null);
    }
    if (payload.type !== 'user' || !payload.uid) return res.json(null);

    // Revoked/suspended sessions read as "not logged in" — the storefront
    // treats /me:null as anonymous, which is exactly the desired UX.
    const gate = await validateUserAccess({ uid: payload.uid, sid: payload.sid, tv: payload.tv });
    if (!gate.ok) return res.json(null);

    const user = await User.findById(payload.uid).select(
      'discordId googleId username globalName avatar avatarUrl email role createdAt'
    );
    if (!user) return res.json(null);

    res.json({
      _id: user._id,
      discordId: user.discordId,
      username: user.username,
      globalName: user.globalName,
      avatar: user.avatar,
      avatarUrl: user.avatarUrl || '',
      hasDiscord: !!user.discordId,
      hasGoogle: !!user.googleId,
      email: user.email,
      role: isAdminUser(user) ? 'admin' : 'customer',
      isAdmin: isAdminUser(user),
      createdAt: user.createdAt,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout — clear customer session
router.post('/logout', (req, res) => {
  // Identify the leaving session (best effort) WITHOUT ever logging the JWT
  let uid = '';
  try {
    const payload = jwt.verify(req.cookies?.ls_user || '', process.env.JWT_SECRET);
    if (payload.type === 'user' && payload.uid) uid = String(payload.uid);
    // Mark the session record revoked so the Sessions tab shows the truth
    if (payload.sid) revokeSessionBySid(payload.sid, 'logout').catch(() => {});
  } catch {
    uid = '';
  }
  res.clearCookie('ls_user', { httpOnly: true, sameSite: 'lax', secure: isProd });
  res.json({ message: 'تم تسجيل الخروج' });
  if (uid) {
    User.findById(uid)
      .select('username globalName discordId')
      .then((user) =>
        logAuthEvent({
          event: 'تسجيل خروج',
          ok: true,
          username: user?.globalName || user?.username,
          discordId: user?.discordId,
        })
      )
      .catch(() => {});
  }
});

export default router;
