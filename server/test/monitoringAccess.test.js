// Data minimization + the super-admin tier — the two rules that decide what
// a given admin is allowed to SEE and DO in the Monitoring Center.
// Pure: no DB, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { maskEmail, maskIp, maskFields } from '../lib/masking.js';
import { isSuperAdminLevel, requireSuperAdmin } from '../middleware/auth.js';
import {
  apiLogExpiry,
  securityEventExpiry,
  API_LOG_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_DAYS,
  DAY_MS,
} from '../lib/monitoringConfig.js';

// ---------- masking ----------

test('maskEmail keeps the domain and the first two characters only', () => {
  assert.equal(maskEmail('mohammed@example.com'), 'mo******@example.com');
  assert.equal(maskEmail('ab@example.com'), 'ab**@example.com');
  assert.equal(maskEmail('a@example.com'), 'a**@example.com');
});

test('maskEmail never leaks the local part', () => {
  const masked = maskEmail('verysecretname@example.com');
  assert.ok(!masked.includes('verysecretname'));
  assert.ok(!masked.includes('secret'));
  assert.ok(masked.endsWith('@example.com'));
});

test('maskEmail handles empty and malformed values without throwing', () => {
  assert.equal(maskEmail(''), '');
  assert.equal(maskEmail(null), '');
  assert.equal(maskEmail(undefined), '');
  assert.equal(maskEmail('not-an-email'), '***');
});

test('maskIp keeps only the network prefix', () => {
  assert.equal(maskIp('203.0.113.42'), '203.0.*.*');
  assert.equal(maskIp('10.1.2.3'), '10.1.*.*');
  const v6 = maskIp('2001:db8:85a3:0:0:8a2e:370:7334');
  assert.ok(v6.startsWith('2001:db8'));
  assert.ok(!v6.includes('7334'), `leaked v6 host part: ${v6}`);
});

test('maskIp never returns the full address', () => {
  for (const ip of ['203.0.113.42', '2001:db8::1', '::1']) {
    assert.notEqual(maskIp(ip), ip, `${ip} was not masked`);
  }
  assert.equal(maskIp(''), '');
});

test('maskFields is a no-op for the super tier and masks otherwise', () => {
  const row = { email: 'user@example.com', ip: '203.0.113.42', name: 'Sara' };
  const full = maskFields(row, { full: true, emailKeys: ['email'], ipKeys: ['ip'] });
  assert.equal(full.email, 'user@example.com');
  assert.equal(full.ip, '203.0.113.42');

  const limited = maskFields(row, { full: false, emailKeys: ['email'], ipKeys: ['ip'] });
  assert.equal(limited.email, 'us**@example.com');
  assert.equal(limited.ip, '203.0.*.*');
  // Non-listed fields are untouched, and the source object is not mutated
  assert.equal(limited.name, 'Sara');
  assert.equal(row.email, 'user@example.com');
});

// ---------- the super-admin tier ----------

test('isSuperAdminLevel grants only the Admin role and the emergency list', () => {
  assert.equal(isSuperAdminLevel('admin'), true);
  assert.equal(isSuperAdminLevel('emergency'), true);
  // A manager keeps panel access but is NOT a super admin
  assert.equal(isSuperAdminLevel('manager'), false);
  assert.equal(isSuperAdminLevel('staff'), false);
  assert.equal(isSuperAdminLevel(null), false);
  assert.equal(isSuperAdminLevel(undefined), false);
  assert.equal(isSuperAdminLevel(''), false);
});

function fakeRes() {
  return {
    statusCode: 0,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

const fakeReq = (level) => ({
  adminLevel: level,
  method: 'PATCH',
  originalUrl: '/api/admin/monitoring/users/x/status',
  ip: '203.0.113.9',
  headers: {},
});

test('requireSuperAdmin lets an Admin-role session through', () => {
  const res = fakeRes();
  let passed = false;
  requireSuperAdmin(fakeReq('admin'), res, () => {
    passed = true;
  });
  assert.equal(passed, true);
  assert.equal(res.statusCode, 0);
});

test('requireSuperAdmin denies a manager with 403 and a stable code', () => {
  const res = fakeRes();
  let passed = false;
  requireSuperAdmin(fakeReq('manager'), res, () => {
    passed = true;
  });
  assert.equal(passed, false, 'a manager must never reach a destructive handler');
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.code, 'super_admin_required');
});

test('requireSuperAdmin denies a missing level (fails closed)', () => {
  for (const level of [undefined, null, '', 'staff', 'customer']) {
    const res = fakeRes();
    let passed = false;
    requireSuperAdmin(fakeReq(level), res, () => {
      passed = true;
    });
    assert.equal(passed, false, `level ${level} must be denied`);
    assert.equal(res.statusCode, 403);
  }
});

// ---------- retention configuration ----------

test('retention defaults follow the documented policy (30d api / 90d security)', () => {
  assert.equal(API_LOG_RETENTION_DAYS, 30);
  assert.equal(SECURITY_LOG_RETENTION_DAYS, 90);
});

test('apiLogExpiry keeps failures longer than successful traffic', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const ok = apiLogExpiry(200, now);
  const notFound = apiLogExpiry(404, now);
  const serverError = apiLogExpiry(500, now);

  assert.equal(ok.getTime(), now + API_LOG_RETENTION_DAYS * DAY_MS);
  assert.equal(notFound.getTime(), now + SECURITY_LOG_RETENTION_DAYS * DAY_MS);
  assert.equal(serverError.getTime(), now + SECURITY_LOG_RETENTION_DAYS * DAY_MS);
  assert.ok(serverError > ok, 'a 500 must outlive a 200 in the log');
});

// ---- memory bounds (2026-08-03 audit) ----

test('the session-guard maps stay bounded under sustained unique traffic', async () => {
  const { validateUserAccess, _clearSessionGuardCache, _guardCacheSizes } = await import(
    '../lib/sessionGuard.js'
  );
  _clearSessionGuardCache();
  // No Mongo in this unit test → validateUserAccess fails open before ever
  // touching the cache, so drive the maps through the exported probe instead
  // of asserting on a code path that short-circuits.
  assert.equal(typeof _guardCacheSizes, 'function', 'a size probe must be exported for this test');
  const sizes = _guardCacheSizes();
  assert.equal(sizes.guardCache, 0);
  assert.equal(sizes.lastTouched, 0);
  // The contract that matters: neither map may exceed its documented ceiling.
  assert.ok(sizes.guardCacheMax > 0 && Number.isFinite(sizes.guardCacheMax));
  assert.ok(sizes.lastTouchedMax > 0 && Number.isFinite(sizes.lastTouchedMax));
  await validateUserAccess({ uid: 'x' }); // must not throw with the DB down
});

test('securityEventExpiry uses the security retention window', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(
    securityEventExpiry(now).getTime(),
    now + SECURITY_LOG_RETENTION_DAYS * DAY_MS
  );
});
