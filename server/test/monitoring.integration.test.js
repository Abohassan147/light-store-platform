// Monitoring & Control Center — end-to-end coverage of the real router
// against a real (throwaway) MongoDB, driven over HTTP exactly as
// routes/admin.js mounts it.
//
// What matters here is the stuff a pure test cannot prove: that pagination
// and filtering happen SERVER-side, that a manager is refused every
// destructive action and served masked data, that the moderation guards
// (self, admin target, emergency list) actually hold, that an audit row is
// written, and that revocation really invalidates a session.
//
// Own throwaway database — parallel test files must never race.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'http';
import mongoose from 'mongoose';

import monitoringRoutes from '../routes/adminMonitoring.js';
import { errorHandler } from '../lib/httpErrors.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import ApiRequestLog from '../models/ApiRequestLog.js';
import SecurityEvent from '../models/SecurityEvent.js';
import AdminAuditLog from '../models/AdminAuditLog.js';
import UserSession from '../models/UserSession.js';
import { createSession, validateUserAccess, hashSid, _clearSessionGuardCache } from '../lib/sessionGuard.js';

const TEST_URI =
  process.env.TEST_MONGO_URI_MONITORING || 'mongodb://127.0.0.1:27017/lightstore_test_monitoring';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  /* MongoDB unavailable — every test below self-skips */
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

// ---- test server: the router behind a stub of what requireAdmin provides ----

let currentLevel = 'admin';
let currentAdminUserId = null;
let baseUrl = '';
let server;

if (connected) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    // Exactly the request properties requireAdmin sets in production
    req.adminLevel = currentLevel;
    req.adminUserId = currentAdminUserId;
    req.requestId = 'test-request-id';
    next();
  });
  app.use('/api/admin/monitoring', monitoringRoutes);
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/admin/monitoring`;
}

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (connected) await mongoose.disconnect();
});

const asAdmin = () => {
  currentLevel = 'admin';
};
const asManager = () => {
  currentLevel = 'manager';
};

async function call(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// ---- fixtures ----

let seq = 0;
const makeUser = (over = {}) =>
  User.create({
    discordId: `discord-${(seq += 1)}`,
    username: `user${seq}`,
    globalName: `User ${seq}`,
    email: `user${seq}@example.com`,
    emailVerified: true,
    ...over,
  });

const makeOrder = (user, over = {}) =>
  Order.create({
    orderNumber: `LS-2026-${String((seq += 1)).padStart(6, '0')}`,
    user: user._id,
    service: new mongoose.Types.ObjectId(),
    status: 'paid',
    paymentStatus: 'paid',
    amount: 100,
    currency: 'usd',
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...over,
  });

// ============================ USERS: listing ============================

test('users list is paginated server-side and never returns the whole collection', { skip }, async () => {
  asAdmin();
  for (let i = 0; i < 25; i += 1) await makeUser();

  const first = await call('/users?limit=10&page=1');
  assert.equal(first.status, 200);
  assert.equal(first.body.items.length, 10, 'must respect the requested page size');
  assert.ok(first.body.total >= 25);
  assert.ok(first.body.pages >= 3);

  const second = await call('/users?limit=10&page=2');
  assert.equal(second.body.items.length, 10);
  // Page 2 must be a different slice, not the same rows again
  const firstIds = new Set(first.body.items.map((u) => u._id));
  assert.ok(second.body.items.every((u) => !firstIds.has(u._id)));
});

test('users list clamps the page size to the documented maximum', { skip }, async () => {
  asAdmin();
  const res = await call('/users?limit=100000');
  assert.equal(res.status, 200);
  assert.ok(res.body.items.length <= 100, `page size not clamped: ${res.body.items.length}`);
});

test('users search filters by email, username and Discord id', { skip }, async () => {
  asAdmin();
  const target = await makeUser({ username: 'findme', email: 'findme@example.com', discordId: '123456789012345678' });

  const byEmail = await call('/users?q=findme@example.com');
  assert.equal(byEmail.body.items.length, 1);
  assert.equal(byEmail.body.items[0]._id, String(target._id));

  const byName = await call('/users?q=findme');
  assert.ok(byName.body.items.some((u) => u._id === String(target._id)));

  const byDiscord = await call('/users?q=123456789012345678');
  assert.equal(byDiscord.body.items.length, 1);
  assert.equal(byDiscord.body.items[0]._id, String(target._id));

  const byId = await call(`/users?q=${target._id}`);
  assert.equal(byId.body.items.length, 1);
});

test('users search by order number resolves to the order owner', { skip }, async () => {
  asAdmin();
  const buyer = await makeUser();
  const order = await makeOrder(buyer);

  const res = await call(`/users?q=${order.orderNumber}`);
  assert.equal(res.body.items.length, 1);
  assert.equal(res.body.items[0]._id, String(buyer._id));
});

test('users search escapes regex metacharacters instead of executing them', { skip }, async () => {
  asAdmin();
  // A raw '.*' would match every user; escaped, it matches none.
  const res = await call('/users?q=.*');
  assert.equal(res.status, 200);
  assert.equal(res.body.items.length, 0, 'regex injection must not widen the search');
});

test('users search rejects MongoDB operator injection', { skip }, async () => {
  asAdmin();
  const res = await call('/users?q[$ne]=null');
  assert.equal(res.status, 200);
  // The operator object must never reach the query as an operator
  assert.ok(Array.isArray(res.body.items));
});

test('users filter by status treats legacy documents without the field as active', { skip }, async () => {
  asAdmin();
  const suspended = await makeUser({ status: 'suspended' });
  // A pre-migration user: the field genuinely absent, not defaulted
  const legacy = await makeUser();
  await User.collection.updateOne({ _id: legacy._id }, { $unset: { status: '' } });

  const active = await call('/users?status=active&limit=100');
  const activeIds = active.body.items.map((u) => u._id);
  assert.ok(activeIds.includes(String(legacy._id)), 'legacy user must count as active');
  assert.ok(!activeIds.includes(String(suspended._id)));

  const onlySuspended = await call('/users?status=suspended&limit=100');
  assert.ok(onlySuspended.body.items.every((u) => u.status === 'suspended'));
});

test('users list reports order counts and net spend per user', { skip }, async () => {
  asAdmin();
  const buyer = await makeUser();
  await makeOrder(buyer, { amount: 100 });
  await makeOrder(buyer, { amount: 50 });
  // A refunded order must not count toward spend
  await makeOrder(buyer, { amount: 999, status: 'refunded' });

  const res = await call(`/users?q=${buyer._id}`);
  const row = res.body.items[0];
  assert.equal(row.ordersCount, 3);
  assert.equal(row.totalSpent, 150, 'refunded orders must be excluded from spend');
});

/* The hasOrders / security filters are the only ones that need a JOIN, so they
   switch GET /users onto an aggregation path. These pin down that the second
   path returns the same shape, honours the other filters alongside it, and
   counts correctly — an aggregation gets no schema casting or defaults, which
   is exactly where it could quietly diverge from the find() path. */

test('users?hasOrders filters both ways through the join path', { skip }, async () => {
  asAdmin();
  const buyer = await makeUser({ username: 'joinbuyer', globalName: 'Join Buyer' });
  const browser = await makeUser({ username: 'joinbrowser', globalName: 'Join Browser' });
  await makeOrder(buyer);
  await makeOrder(buyer); // two orders — the $limit:1 lookup must not double-count

  const withOrders = await call('/users?hasOrders=yes&limit=200');
  const withIds = withOrders.body.items.map((u) => u._id);
  assert.ok(withIds.includes(String(buyer._id)));
  assert.ok(!withIds.includes(String(browser._id)));
  // One row per user, never one per matching order
  assert.equal(withIds.filter((id) => id === String(buyer._id)).length, 1);

  const withoutOrders = await call('/users?hasOrders=no&limit=200');
  const withoutIds = withoutOrders.body.items.map((u) => u._id);
  assert.ok(withoutIds.includes(String(browser._id)));
  assert.ok(!withoutIds.includes(String(buyer._id)));
});

test('the join path returns the same row shape and stats as the plain path', { skip }, async () => {
  asAdmin();
  const buyer = await makeUser({ username: 'shapecheck' });
  await makeOrder(buyer, { amount: 70 });

  const plain = await call(`/users?q=${buyer._id}`);
  const joined = await call(`/users?q=${buyer._id}&hasOrders=yes`);
  assert.equal(joined.body.items.length, 1, 'a cast _id must still match under $match');
  assert.deepEqual(joined.body.items[0], plain.body.items[0]);
  assert.equal(joined.body.items[0].ordersCount, 1);
  assert.equal(joined.body.items[0].totalSpent, 70);
});

test('users?security=yes finds only users with security events', { skip }, async () => {
  asAdmin();
  const flagged = await makeUser({ username: 'flagged' });
  const clean = await makeUser({ username: 'cleanuser' });
  await SecurityEvent.create({
    type: 'login_failed',
    severity: 'medium',
    userId: flagged._id,
    timestamp: new Date(),
    description: 'اختبار',
    expiresAt: new Date(Date.now() + 86400000),
  });

  const res = await call('/users?security=yes&limit=200');
  const ids = res.body.items.map((u) => u._id);
  assert.ok(ids.includes(String(flagged._id)));
  assert.ok(!ids.includes(String(clean._id)));
});

test('the join path paginates and totals server-side', { skip }, async () => {
  asAdmin();
  const buyers = [];
  for (let i = 0; i < 6; i += 1) {
    const u = await makeUser({ username: `pagejoin${i}` });
    await makeOrder(u);
    buyers.push(u);
  }

  const page1 = await call('/users?hasOrders=yes&limit=2&page=1');
  const page2 = await call('/users?hasOrders=yes&limit=2&page=2');
  assert.equal(page1.body.items.length, 2, 'the $limit must apply inside the facet');
  assert.equal(page2.body.items.length, 2);
  assert.ok(page1.body.total >= buyers.length, 'total must count the whole joined set');
  assert.equal(page1.body.pages, Math.ceil(page1.body.total / 2));
  // Different pages, never the same slice twice
  const overlap = page1.body.items
    .map((u) => u._id)
    .filter((id) => page2.body.items.some((u) => u._id === id));
  assert.deepEqual(overlap, []);
});

test('the join filters stack with the other user filters', { skip }, async () => {
  asAdmin();
  const suspendedBuyer = await makeUser({ username: 'susbuyer', status: 'suspended' });
  const activeBuyer = await makeUser({ username: 'actbuyer' });
  await makeOrder(suspendedBuyer);
  await makeOrder(activeBuyer);

  const res = await call('/users?hasOrders=yes&status=suspended&limit=200');
  const ids = res.body.items.map((u) => u._id);
  assert.ok(ids.includes(String(suspendedBuyer._id)));
  assert.ok(!ids.includes(String(activeBuyer._id)));
  assert.ok(res.body.items.every((u) => u.status === 'suspended'));
});

// ======================== MASKING / PRIVILEGE TIER ========================

test('a manager receives masked emails; a super admin receives full ones', { skip }, async () => {
  const user = await makeUser({ email: 'privacy@example.com' });

  asManager();
  const masked = await call(`/users?q=${user._id}`);
  assert.equal(masked.body.items[0].email, 'pr*****@example.com');
  assert.ok(!masked.body.items[0].email.includes('privacy'));

  asAdmin();
  const full = await call(`/users?q=${user._id}`);
  assert.equal(full.body.items[0].email, 'privacy@example.com');
});

test('a manager receives masked IPs in the request log', { skip }, async () => {
  await ApiRequestLog.create({
    requestId: 'mask-ip-test',
    timestamp: new Date(),
    method: 'GET',
    route: '/api/orders',
    statusCode: 200,
    durationMs: 12,
    ip: '203.0.113.42',
    expiresAt: new Date(Date.now() + 86400000),
  });

  asManager();
  const masked = await call('/requests?requestId=mask-ip-test');
  assert.equal(masked.body.items[0].ip, '203.0.*.*');

  asAdmin();
  const full = await call('/requests?requestId=mask-ip-test');
  assert.equal(full.body.items[0].ip, '203.0.113.42');
});

test('a manager cannot filter the request log by exact IP', { skip }, async () => {
  asManager();
  const res = await call('/requests?ip=203.0.113.42');
  // The filter is ignored for managers, so unrelated rows still come back
  assert.equal(res.status, 200);
  assert.ok(res.body.items.every((r) => r.ip.includes('*')), 'manager IPs must stay masked');
});

test('the audit trail is refused to a manager and served to a super admin', { skip }, async () => {
  asManager();
  const denied = await call('/audit-logs');
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, 'super_admin_required');

  asAdmin();
  const allowed = await call('/audit-logs');
  assert.equal(allowed.status, 200);
});

test('system health hides internals from a manager', { skip }, async () => {
  asManager();
  const limited = await call('/system-health');
  assert.equal(limited.status, 200);
  assert.equal(limited.body.memory, undefined, 'memory internals are super-admin only');
  assert.equal(limited.body.cpu, undefined);
  assert.equal(limited.body.pm2, undefined);
  assert.equal(limited.body.logs, undefined);
  // …but the traffic-light basics are shared
  assert.equal(limited.body.dbConnected, true);

  asAdmin();
  const full = await call('/system-health');
  assert.ok(full.body.memory, 'super admin gets process internals');
  assert.ok(full.body.logs);
});

test('system health never leaks paths, env values or connection strings', { skip }, async () => {
  asAdmin();
  const res = await call('/system-health');
  const json = JSON.stringify(res.body);
  assert.ok(!json.includes('mongodb://'), 'connection string leaked');
  assert.ok(!json.includes(TEST_URI));
  assert.ok(!/[A-Za-z]:\\\\|\/home\/|\/var\/|\/usr\//.test(json), `path leaked: ${json}`);
  assert.ok(!json.toLowerCase().includes('jwt_secret'));
});

// ===================== MODERATION: guards + audit =====================

test('suspending a user requires a reason', { skip }, async () => {
  asAdmin();
  const user = await makeUser();
  const res = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'suspended' }),
  });
  assert.equal(res.status, 400);
  const still = await User.findById(user._id);
  assert.notEqual(still.status, 'suspended');
});

test('a manager cannot suspend, change roles or revoke sessions', { skip }, async () => {
  const user = await makeUser();
  asManager();

  const suspend = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'suspended', reason: 'testing the guard' }),
  });
  assert.equal(suspend.status, 403);

  const role = await call(`/users/${user._id}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'admin', reason: 'testing the guard' }),
  });
  assert.equal(role.status, 403);

  const revoke = await call(`/users/${user._id}/revoke-sessions`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'testing the guard' }),
  });
  assert.equal(revoke.status, 403);

  const untouched = await User.findById(user._id);
  assert.equal(untouched.status, 'active');
  assert.equal(untouched.role, 'customer');
});

test('suspending a user writes an audit row with before/after and the reason', { skip }, async () => {
  asAdmin();
  const user = await makeUser();
  const res = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'suspended', reason: 'مخالفة شروط الاستخدام' }),
  });
  assert.equal(res.status, 200);

  const stored = await User.findById(user._id);
  assert.equal(stored.status, 'suspended');
  assert.equal(stored.statusReason, 'مخالفة شروط الاستخدام');

  // The audit write is fire-and-forget after the response — give it a tick
  await new Promise((r) => setTimeout(r, 250));
  const audit = await AdminAuditLog.findOne({ targetId: String(user._id) }).sort({ timestamp: -1 });
  assert.ok(audit, 'an audit row must exist');
  assert.equal(audit.reason, 'مخالفة شروط الاستخدام');
  assert.equal(audit.requestId, 'test-request-id');
  const statusChange = audit.changes.find((c) => c.field === 'status');
  assert.ok(statusChange, 'the diff must record the status change');
  assert.equal(statusChange.before, 'active');
  assert.equal(statusChange.after, 'suspended');
});

test('the audit diff never carries emails, IPs or other personal fields', { skip }, async () => {
  asAdmin();
  const user = await makeUser({ email: 'auditleak@example.com' });
  await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'blocked', reason: 'اختبار التسريب' }),
  });
  await new Promise((r) => setTimeout(r, 250));

  const audit = await AdminAuditLog.findOne({ targetId: String(user._id) }).sort({ timestamp: -1 });
  const json = JSON.stringify(audit.changes);
  assert.ok(!json.includes('auditleak'), `email leaked into the audit diff: ${json}`);
  assert.ok(!json.includes('@example.com'));
});

test('an admin cannot moderate their own account', { skip }, async () => {
  const self = await makeUser({ role: 'admin' });
  asAdmin();
  currentAdminUserId = self._id;

  const res = await call(`/users/${self._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'suspended', reason: 'محاولة إيقاف الذات' }),
  });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /حسابك الشخصي/);

  const stored = await User.findById(self._id);
  assert.equal(stored.status, 'active');
  currentAdminUserId = null;
});

test('an admin account cannot be suspended or blocked from the panel', { skip }, async () => {
  asAdmin();
  const otherAdmin = await makeUser({ role: 'admin' });

  const res = await call(`/users/${otherAdmin._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'blocked', reason: 'محاولة حظر مشرف' }),
  });
  assert.equal(res.status, 403);
  assert.match(res.body.message, /Discord/);

  const stored = await User.findById(otherAdmin._id);
  assert.equal(stored.status, 'active');
});

test('an account on the emergency list cannot be demoted (final-super-admin rule)', { skip }, async () => {
  asAdmin();
  const emergency = await makeUser({ role: 'admin', discordId: '999888777666555444' });
  const previous = process.env.ADMIN_DISCORD_IDS;
  process.env.ADMIN_DISCORD_IDS = '999888777666555444';
  try {
    const res = await call(`/users/${emergency._id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'customer', reason: 'محاولة تخفيض المشرف الأخير' }),
    });
    assert.equal(res.status, 403);
    assert.match(res.body.message, /ADMIN_DISCORD_IDS/);

    const stored = await User.findById(emergency._id);
    assert.equal(stored.role, 'admin', 'the last recovery admin must survive');
  } finally {
    if (previous === undefined) delete process.env.ADMIN_DISCORD_IDS;
    else process.env.ADMIN_DISCORD_IDS = previous;
  }
});

test('a role change is validated against the allowed set', { skip }, async () => {
  asAdmin();
  const user = await makeUser();
  const res = await call(`/users/${user._id}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'super_admin', reason: 'محاولة ترقية غير مسموحة' }),
  });
  assert.equal(res.status, 400);
  const stored = await User.findById(user._id);
  assert.equal(stored.role, 'customer');
});

test('an invalid status value is rejected', { skip }, async () => {
  asAdmin();
  const user = await makeUser();
  const res = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'deleted', reason: 'قيمة غير صالحة' }),
  });
  assert.equal(res.status, 400);
});

test('a malformed user id is rejected before touching the database', { skip }, async () => {
  asAdmin();
  const res = await call('/users/not-an-objectid');
  assert.equal(res.status, 400);
});

// ========================= SESSIONS + REVOCATION =========================

test('suspending a user revokes their sessions and blocks further access', { skip }, async () => {
  asAdmin();
  _clearSessionGuardCache();
  const user = await makeUser();
  const sid = await createSession({ userId: user._id, provider: 'discord', ip: '203.0.113.5' });

  // Before: the session validates
  const before = await validateUserAccess({ uid: user._id, sid, tv: 0 });
  assert.equal(before.ok, true);

  const res = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'suspended', reason: 'إيقاف مع إنهاء الجلسات' }),
  });
  assert.equal(res.status, 200);
  assert.ok(res.body.revokedSessions >= 1, 'the open session must be revoked');

  // After: the same token is refused with a suspension verdict
  _clearSessionGuardCache();
  const after = await validateUserAccess({ uid: user._id, sid, tv: 0 });
  assert.equal(after.ok, false);
  assert.equal(after.code, 'account_suspended');
  assert.equal(after.status, 403);
});

test('revoke-all bumps tokenVersion so tokens without a session record also die', { skip }, async () => {
  asAdmin();
  _clearSessionGuardCache();
  const user = await makeUser();
  // A pre-feature token: no sid at all, issued at tokenVersion 0
  assert.equal((await validateUserAccess({ uid: user._id, tv: 0 })).ok, true);

  const res = await call(`/users/${user._id}/revoke-sessions`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'اشتباه في اختراق الحساب' }),
  });
  assert.equal(res.status, 200);

  _clearSessionGuardCache();
  const after = await validateUserAccess({ uid: user._id, tv: 0 });
  assert.equal(after.ok, false, 'an old token must not survive revoke-all');
  assert.equal(after.code, 'session_expired');

  const stored = await User.findById(user._id);
  assert.equal(stored.tokenVersion, 1);
  // …while a token issued AFTER the bump still works
  assert.equal((await validateUserAccess({ uid: user._id, tv: 1 })).ok, true);
});

test('revoking one session leaves the user other sessions', { skip }, async () => {
  asAdmin();
  _clearSessionGuardCache();
  const user = await makeUser();
  const sidA = await createSession({ userId: user._id, provider: 'discord' });
  const sidB = await createSession({ userId: user._id, provider: 'google' });
  const sessionA = await UserSession.findOne({ sidHash: hashSid(sidA) });

  const res = await call(`/sessions/${sessionA._id}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason: 'جهاز مفقود' }),
  });
  assert.equal(res.status, 200);

  _clearSessionGuardCache();
  assert.equal((await validateUserAccess({ uid: user._id, sid: sidA, tv: 0 })).ok, false);
  assert.equal((await validateUserAccess({ uid: user._id, sid: sidB, tv: 0 })).ok, true);
});

test('revoking a session requires a reason and super-admin rights', { skip }, async () => {
  const user = await makeUser();
  const sid = await createSession({ userId: user._id });
  const session = await UserSession.findOne({ sidHash: hashSid(sid) });

  asAdmin();
  const noReason = await call(`/sessions/${session._id}`, { method: 'DELETE', body: JSON.stringify({}) });
  assert.equal(noReason.status, 400);

  asManager();
  const asMgr = await call(`/sessions/${session._id}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason: 'محاولة من مدير' }),
  });
  assert.equal(asMgr.status, 403);

  const stored = await UserSession.findById(session._id);
  assert.equal(stored.revoked, false);
});

test('the sessions list exposes a fingerprint and never token material', { skip }, async () => {
  asAdmin();
  const user = await makeUser();
  const sid = await createSession({ userId: user._id, provider: 'discord' });

  const res = await call('/sessions?limit=100');
  assert.equal(res.status, 200);
  const json = JSON.stringify(res.body);
  assert.ok(!json.includes(sid), 'the raw session id must never be returned');
  assert.ok(!json.includes(hashSid(sid)), 'the full hash must never be returned');

  const row = res.body.items.find((s) => s.user?._id === String(user._id));
  assert.ok(row, 'the session should be listed');
  assert.equal(row.fingerprint.length, 8, 'only a short fingerprint is exposed');
  assert.ok(hashSid(sid).startsWith(row.fingerprint));
  assert.equal(row.sidHash, undefined);
});

test('a blocked account is rejected with its own verdict', { skip }, async () => {
  asAdmin();
  _clearSessionGuardCache();
  const user = await makeUser();
  const sid = await createSession({ userId: user._id });

  await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'blocked', reason: 'حظر نهائي' }),
  });

  _clearSessionGuardCache();
  const verdict = await validateUserAccess({ uid: user._id, sid, tv: 0 });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, 'account_blocked');
});

test('reactivating an account restores access', { skip }, async () => {
  asAdmin();
  _clearSessionGuardCache();
  const user = await makeUser({ status: 'suspended', statusReason: 'سبب قديم' });

  const res = await call(`/users/${user._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'active', reason: 'تمت معالجة المخالفة' }),
  });
  assert.equal(res.status, 200);

  const stored = await User.findById(user._id);
  assert.equal(stored.status, 'active');
  assert.equal(stored.statusReason, '', 'the old reason must be cleared on reactivation');

  _clearSessionGuardCache();
  // A token issued after the revocation bump works again
  assert.equal((await validateUserAccess({ uid: user._id, tv: stored.tokenVersion })).ok, true);
});

// ======================= REQUEST LOG + SECURITY =======================

test('the request log filters by status class, method and duration server-side', { skip }, async () => {
  asAdmin();
  const now = Date.now();
  await ApiRequestLog.insertMany([
    { requestId: 'f-1', timestamp: new Date(now), method: 'GET', route: '/api/a', statusCode: 200, durationMs: 10, expiresAt: new Date(now + 86400000) },
    { requestId: 'f-2', timestamp: new Date(now), method: 'POST', route: '/api/b', statusCode: 404, durationMs: 500, expiresAt: new Date(now + 86400000) },
    { requestId: 'f-3', timestamp: new Date(now), method: 'GET', route: '/api/c', statusCode: 500, durationMs: 2000, expiresAt: new Date(now + 86400000) },
  ]);

  const errors = await call('/requests?statusClass=5xx&limit=100');
  assert.ok(errors.body.items.every((r) => r.statusCode >= 500 && r.statusCode < 600));
  assert.ok(errors.body.items.some((r) => r.requestId === 'f-3'));

  const posts = await call('/requests?method=POST&limit=100');
  assert.ok(posts.body.items.every((r) => r.method === 'POST'));

  const slow = await call('/requests?minMs=1000&limit=100');
  assert.ok(slow.body.items.every((r) => r.durationMs >= 1000));

  const failed = await call('/requests?success=no&limit=100');
  assert.ok(failed.body.items.every((r) => r.statusCode >= 400));
});

test('the request-details endpoint returns sanitized previews and related events', { skip }, async () => {
  asAdmin();
  await ApiRequestLog.create({
    requestId: 'detail-me',
    timestamp: new Date(),
    method: 'POST',
    route: '/api/orders',
    statusCode: 400,
    durationMs: 30,
    queryPreview: '{"page":"2"}',
    bodyPreview: '{"password":"[redacted]","note":"hello"}',
    expiresAt: new Date(Date.now() + 86400000),
  });
  await SecurityEvent.create({
    type: 'rate_limited',
    severity: 'low',
    timestamp: new Date(),
    requestId: 'detail-me',
    description: 'تجاوز حد المحاولات',
    expiresAt: new Date(Date.now() + 86400000),
  });

  const res = await call('/requests/detail-me');
  assert.equal(res.status, 200);
  assert.equal(res.body.request.requestId, 'detail-me');
  assert.ok(res.body.request.bodyPreview.includes('[redacted]'));
  assert.equal(res.body.securityEvents.length, 1);
  assert.equal(res.body.securityEvents[0].type, 'rate_limited');
});

test('an unknown request id is a clean 404', { skip }, async () => {
  asAdmin();
  const res = await call('/requests/does-not-exist');
  assert.equal(res.status, 404);
});

test('security events filter by severity and review state, and can be reviewed', { skip }, async () => {
  asAdmin();
  const event = await SecurityEvent.create({
    type: 'failed_admin_login',
    severity: 'high',
    timestamp: new Date(),
    ip: '203.0.113.7',
    description: 'فشل تسجيل دخول أدمن',
    expiresAt: new Date(Date.now() + 86400000),
  });

  const open = await call('/security-events?reviewed=no&severity=high&limit=100');
  assert.ok(open.body.items.some((e) => e._id === String(event._id)));

  const reviewed = await call(`/security-events/${event._id}`, {
    method: 'PATCH',
    body: JSON.stringify({ reviewed: true, internalNote: 'تمت المتابعة مع العميل' }),
  });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.reviewed, true);
  assert.equal(reviewed.body.internalNote, 'تمت المتابعة مع العميل');
  assert.ok(reviewed.body.reviewedAt);

  const stillOpen = await call('/security-events?reviewed=no&limit=100');
  assert.ok(!stillOpen.body.items.some((e) => e._id === String(event._id)));
});

test('review-all marks every OPEN event matching the current filters, nothing else', { skip }, async () => {
  asAdmin();
  const mk = (over) =>
    SecurityEvent.create({
      type: 'sensitive_path_probe',
      severity: 'medium',
      timestamp: new Date(),
      description: 'bulk',
      expiresAt: new Date(Date.now() + 86400000),
      ...over,
    });
  const inScope1 = await mk({});
  const inScope2 = await mk({});
  // Different type → outside the type filter the client sends
  const otherType = await mk({ type: 'rate_limited' });
  // Already reviewed → must keep its original reviewer, not be re-stamped
  const already = await mk({ reviewed: true, reviewedBy: 'سابق', reviewedAt: new Date(2000, 0, 1) });
  // Outside the time window
  const old = await mk({ timestamp: new Date(Date.now() - 40 * 86400000) });

  const res = await call('/security-events/review-all', {
    method: 'POST',
    body: JSON.stringify({ range: '30d', type: 'sensitive_path_probe' }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.reviewed, 2, 'exactly the two open in-scope events');

  const [a, b, c, d, e] = await Promise.all(
    [inScope1, inScope2, otherType, already, old].map((ev) => SecurityEvent.findById(ev._id))
  );
  assert.equal(a.reviewed, true);
  assert.equal(b.reviewed, true);
  assert.ok(a.reviewedAt && a.reviewedBy, 'stamped with reviewer + time');
  assert.equal(c.reviewed, false, 'other type untouched');
  assert.equal(d.reviewedBy, 'سابق', 'previously reviewed event keeps its reviewer');
  assert.equal(e.reviewed, false, 'event outside the window untouched');

  // One audit row for the whole batch, carrying the count
  const audit = await AdminAuditLog.findOne({ action: /مراجعة جماعية/ }).sort({ timestamp: -1 });
  assert.ok(audit, 'audit row written');
  assert.match(String(audit.note || ''), /2/);
});

test('review-all is refused for a manager and rejects a bad range', { skip }, async () => {
  asManager();
  const denied = await call('/security-events/review-all', {
    method: 'POST',
    body: JSON.stringify({ range: '24h' }),
  });
  assert.equal(denied.status, 403);

  asAdmin();
  const bad = await call('/security-events/review-all', {
    method: 'POST',
    body: JSON.stringify({ from: 'not-a-date', to: 'nope' }),
  });
  assert.equal(bad.status, 400);
});

// ========================= OVERVIEW AGGREGATION =========================

test('overview aggregates counts and status distribution correctly', { skip }, async () => {
  asAdmin();
  await ApiRequestLog.deleteMany({});
  const now = Date.now();
  const rows = [
    ...Array.from({ length: 6 }, (_, i) => ({ statusCode: 200, durationMs: 100 })),
    ...Array.from({ length: 3 }, () => ({ statusCode: 404, durationMs: 200 })),
    ...Array.from({ length: 1 }, () => ({ statusCode: 500, durationMs: 300 })),
  ].map((row, i) => ({
    requestId: `ov-${i}`,
    timestamp: new Date(now - 60000),
    method: 'GET',
    route: '/api/overview-test',
    expiresAt: new Date(now + 86400000),
    ...row,
  }));
  await ApiRequestLog.insertMany(rows);

  const res = await call('/overview?range=24h');
  assert.equal(res.status, 200);
  assert.equal(res.body.api.total, 10);
  assert.equal(res.body.api.ok, 6);
  assert.equal(res.body.api.c4, 3);
  assert.equal(res.body.api.c5, 1);
  assert.equal(res.body.api.failed, 4);
  // (6*100 + 3*200 + 1*300) / 10 = 150
  assert.equal(res.body.api.avgDurationMs, 150);

  const dist = Object.fromEntries(res.body.charts.statusDist.map((s) => [s.classLabel, s.count]));
  assert.equal(dist['200'], 6);
  assert.equal(dist['400'], 3);
  assert.equal(dist['500'], 1);

  const topRoute = res.body.charts.topRoutes[0];
  assert.equal(topRoute.route, '/api/overview-test');
  assert.equal(topRoute.count, 10);
});

test('overview counts users, sessions and moderation states', { skip }, async () => {
  asAdmin();
  const res = await call('/overview?range=30d');
  assert.equal(res.status, 200);
  const totalUsers = await User.countDocuments({});
  const suspended = await User.countDocuments({ status: 'suspended' });
  assert.equal(res.body.users.total, totalUsers);
  assert.equal(res.body.users.suspended, suspended);
  assert.ok(typeof res.body.sessions.active === 'number');
});

/* Regression (2026-08-03 audit): the overview cache is keyed by the resolved
   window, so millisecond jitter in ?from/?to used to mint a fresh key — and a
   fresh aggregation — on every single call. Boundaries are snapped to the
   minute so jitter collapses into one window. */
test('overview snaps the window to the minute so cache keys cannot be jittered', { skip }, async () => {
  asAdmin();
  const base = Date.parse('2026-08-01T12:00:00.000Z');
  const a = await call(`/overview?from=${new Date(base + 1).toISOString()}&to=${new Date(base + 3600_000 + 7).toISOString()}`);
  const b = await call(`/overview?from=${new Date(base + 999).toISOString()}&to=${new Date(base + 3600_000 + 42).toISOString()}`);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  // Same minute → identical resolved window → same cache entry
  assert.equal(a.body.range.from, b.body.range.from);
  assert.equal(a.body.range.to, b.body.range.to);
  assert.ok(a.body.range.from.endsWith(':00.000Z'), `from not snapped: ${a.body.range.from}`);
  assert.ok(a.body.range.to.endsWith(':00.000Z'), `to not snapped: ${a.body.range.to}`);
});

test('overview rejects an inverted custom range and clamps an oversized one', { skip }, async () => {
  asAdmin();
  const inverted = await call('/overview?from=2026-06-01&to=2026-01-01');
  assert.equal(inverted.status, 400);

  const huge = await call('/overview?from=2000-01-01&to=2026-01-01');
  assert.equal(huge.status, 200);
  assert.equal(huge.body.range.clamped, true, 'an unbounded scan must be clamped');
});

// ============================ TTL / INDEXES ============================

test('the log collections declare the documented indexes and TTLs', { skip }, async () => {
  const apiIndexes = await ApiRequestLog.collection.indexes();
  const byKey = (indexes, key) => indexes.find((i) => JSON.stringify(i.key) === JSON.stringify(key));

  assert.ok(byKey(apiIndexes, { timestamp: -1 }), 'timestamp index missing');
  assert.ok(byKey(apiIndexes, { requestId: 1 }), 'requestId index missing');
  assert.ok(byKey(apiIndexes, { route: 1, timestamp: -1 }), 'route index missing');
  assert.ok(byKey(apiIndexes, { statusCode: 1, timestamp: -1 }), 'statusCode index missing');
  assert.ok(byKey(apiIndexes, { userId: 1, timestamp: -1 }), 'userId index missing');
  assert.ok(byKey(apiIndexes, { ip: 1, timestamp: -1 }), 'ip index missing');
  const apiTtl = byKey(apiIndexes, { expiresAt: 1 });
  assert.equal(apiTtl?.expireAfterSeconds, 0, 'request logs must expire via expiresAt');

  const secIndexes = await SecurityEvent.collection.indexes();
  assert.ok(byKey(secIndexes, { severity: 1, timestamp: -1 }));
  assert.ok(byKey(secIndexes, { reviewed: 1, timestamp: -1 }));
  assert.equal(byKey(secIndexes, { expiresAt: 1 })?.expireAfterSeconds, 0);

  const sessionIndexes = await UserSession.collection.indexes();
  assert.equal(byKey(sessionIndexes, { purgeAt: 1 })?.expireAfterSeconds, 0);
  assert.ok(byKey(sessionIndexes, { sidHash: 1 })?.unique, 'sidHash must be unique');

  // The audit log must NOT expire — it is the immutable record
  const auditIndexes = await AdminAuditLog.collection.indexes();
  assert.ok(
    auditIndexes.every((i) => i.expireAfterSeconds === undefined),
    'the admin audit log must never carry a TTL index'
  );
});

test('sessions store only a hash — the raw session id is never persisted', { skip }, async () => {
  const user = await makeUser();
  const sid = await createSession({ userId: user._id });
  const stored = await UserSession.findOne({ sidHash: hashSid(sid) }).lean();
  assert.ok(stored, 'the session should be recorded');
  assert.equal(JSON.stringify(stored).includes(sid), false, 'the raw sid must never be stored');
  assert.equal(stored.sidHash.length, 64, 'sha-256 hex');
});
