// Unit tests for the role-based admin gate decision (middleware/auth.js).
// Pure logic only — the live Discord fetch and the Express plumbing sit above
// this function; every allow/deny path is decided here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideAdminAccess,
  staffRoleIds,
  shouldLogAdminAccess,
  _clearMemberRoleCache,
} from '../middleware/auth.js';

const ROLES = { admin: '1000', manager: '2000', staff: '3000' };

// ---------- admin-access log frequency ----------
// The notice describes a session. It used to live inside the 60s role cache,
// so an admin who merely kept the panel open produced one line per minute.

test('an admin working continuously is announced once, not once per minute', () => {
  _clearMemberRoleCache();
  const HOUR = 60 * 60 * 1000;
  assert.equal(shouldLogAdminAccess('42', 'admin', 0), true);
  assert.equal(shouldLogAdminAccess('42', 'admin', 60_000), false);
  assert.equal(shouldLogAdminAccess('42', 'admin', 5 * 60_000), false);
  assert.equal(shouldLogAdminAccess('42', 'admin', 3 * HOUR), false);
  // …and is announced again once the session window has genuinely passed
  assert.equal(shouldLogAdminAccess('42', 'admin', 7 * HOUR), true);
});

test('a CHANGE of access level is announced immediately — that is a real event', () => {
  _clearMemberRoleCache();
  assert.equal(shouldLogAdminAccess('42', 'admin', 0), true);
  assert.equal(shouldLogAdminAccess('42', 'emergency', 1_000), true);
  assert.equal(shouldLogAdminAccess('42', 'emergency', 2_000), false);
});

test('each admin is tracked separately', () => {
  _clearMemberRoleCache();
  assert.equal(shouldLogAdminAccess('a', 'admin', 0), true);
  assert.equal(shouldLogAdminAccess('b', 'admin', 0), true);
  assert.equal(shouldLogAdminAccess('a', 'admin', 10), false);
});

test('a legacy admin without a Discord id is never silenced', () => {
  _clearMemberRoleCache();
  assert.equal(shouldLogAdminAccess('', 'admin', 0), true);
  assert.equal(shouldLogAdminAccess('', 'admin', 10), true);
});

test('Admin role allows with full level', () => {
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: ['1000', '9999'],
    roles: ROLES,
  });
  assert.equal(v.allow, true);
  assert.equal(v.level, 'admin');
});

test('Manager role allows with manager level', () => {
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: ['2000'],
    roles: ROLES,
  });
  assert.equal(v.allow, true);
  assert.equal(v.level, 'manager');
});

test('Staff role NEVER gets admin access (tickets only)', () => {
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: ['3000'],
    roles: ROLES,
  });
  assert.equal(v.allow, false);
  assert.equal(v.level, 'staff');
  assert.match(v.reason, /التذاكر/);
});

test('losing the Admin role denies immediately — a stale DB role cannot help', () => {
  // decideAdminAccess deliberately takes NO MongoDB role input: whatever
  // role:'admin' is stored, a member without the live Discord role is denied
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: ['9999'], // some unrelated role — admin role was removed
    roles: ROLES,
  });
  assert.equal(v.allow, false);
  assert.equal(v.level, null);
});

test('leaving the guild denies', () => {
  const v = decideAdminAccess({ memberFound: false, memberRoleIds: [], roles: ROLES });
  assert.equal(v.allow, false);
  assert.match(v.reason, /ليس عضواً/);
});

test('emergency list allows (documented break-glass) and says why', () => {
  const outside = decideAdminAccess({
    memberFound: false,
    memberRoleIds: [],
    roles: ROLES,
    isEmergencyId: true,
  });
  assert.equal(outside.allow, true);
  assert.equal(outside.level, 'emergency');
  assert.match(outside.reason, /الطوارئ/);

  const inGuildNoRole = decideAdminAccess({
    memberFound: true,
    memberRoleIds: [],
    roles: ROLES,
    isEmergencyId: true,
  });
  assert.equal(inGuildNoRole.allow, true);
  assert.equal(inGuildNoRole.level, 'emergency');
});

test('a real Admin role wins over the emergency label', () => {
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: ['1000'],
    roles: ROLES,
    isEmergencyId: true,
  });
  assert.equal(v.level, 'admin');
});

test('unconfigured role ids never accidentally match empty member role lists', () => {
  // roles unset ('') must not equal anything
  const v = decideAdminAccess({
    memberFound: true,
    memberRoleIds: [''],
    roles: { admin: '', manager: '', staff: '' },
  });
  assert.equal(v.allow, false);
});

test('staffRoleIds reads the real env var names', () => {
  const env = {
    DISCORD_ADMIN_ROLE_ID: ' 1 ',
    DISCORD_MANAGER_ROLE_ID: '2',
    DISCORD_STAFF_ROLE_ID: '3',
  };
  assert.deepEqual(staffRoleIds(env), { admin: '1', manager: '2', staff: '3' });
});
