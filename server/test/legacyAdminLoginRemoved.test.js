// Guards the removal of the email/password admin login (2026-08-03).
//
// It was the panel's weakest entry point: one shared password, no lockout,
// and a Bearer token that granted the app's highest privilege level. On
// 2026-08-02 a scanner made 31 failed attempts plus 64 rate-limited ones in
// eleven minutes. Administrators sign in with Discord, where access is a live
// guild-role check that can be revoked centrally.
//
// These are source-level assertions in the style of finalAudit.test.js: the
// property being protected is "this code does not exist", which no behavioral
// test can express. If someone reintroduces the flow, this fails loudly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) =>
  readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const exists = (rel) => existsSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)));

test('the POST /login route is gone from the auth router', () => {
  const source = read('routes/auth.js');
  assert.ok(
    !/router\.post\(\s*['"]\/login['"]/.test(source),
    'the email/password admin login endpoint must not exist'
  );
  assert.ok(!source.includes('comparePassword'), 'no password comparison in the auth router');
  assert.ok(!/from ['"]\.\.\/models\/Admin\.js['"]/.test(source), 'auth router must not import Admin');
});

test('no middleware grants privilege from an Authorization header', () => {
  const source = read('middleware/auth.js');
  // The OAuth callbacks legitimately SEND a Bearer header to Discord/Google;
  // what must never happen again is READING one to decide admin access.
  assert.ok(
    !/headers\.authorization/i.test(source),
    'requireAdmin/requireTicketStaff must not read the Authorization header'
  );
  assert.ok(!/req\.adminId\s*=/.test(source), 'req.adminId must never be assigned');
});

test('requireAdmin still accepts the Discord session and the break-glass list', () => {
  const source = read('middleware/auth.js');
  // Removing the password path must not have removed the ways IN.
  assert.ok(source.includes('resolveCookieUser'), 'the Discord session path must remain');
  assert.ok(source.includes('adminDiscordIds'), 'the ADMIN_DISCORD_IDS break-glass must remain');
  assert.ok(source.includes('decideAdminAccess'), 'the live role check must remain');
});

test('the admin-creation scripts no longer ship a password login', () => {
  assert.ok(!exists('reset-admin.js'), 'reset-admin.js must be deleted');
  const seed = read('seed.js');
  assert.ok(!seed.includes('ADMIN_PASSWORD'), 'seed must not create a password admin');
  assert.ok(!/Admin\.create/.test(seed), 'seed must not insert into the Admin collection');
});

test('the Admin model is kept for historical records only', () => {
  // Chat messages and audit rows written before the removal still reference
  // it; deleting the model would strand that history.
  assert.ok(exists('models/Admin.js'), 'the Admin model file must stay for historical rows');
  const chatMessage = read('models/ChatMessage.js');
  assert.ok(chatMessage.includes('authorAdminId'), 'the historical field must remain readable');
});

test('the client has no admin token flow left', () => {
  const clientFile = (rel) =>
    readFileSync(fileURLToPath(new URL(`../../client/${rel}`, import.meta.url)), 'utf8');

  assert.ok(
    !existsSync(fileURLToPath(new URL('../../client/src/context/AuthContext.jsx', import.meta.url))),
    'AuthContext.jsx must be deleted'
  );

  const axios = clientFile('src/api/axios.js');
  assert.ok(
    !/config\.headers\.Authorization\s*=/.test(axios),
    'the client must not attach an Authorization header'
  );

  const login = clientFile('src/pages/admin/Login.jsx');
  assert.ok(!/type=["']password["']/.test(login), 'no password field on the admin login page');
  assert.ok(login.includes('loginWithDiscord'), 'the Discord sign-in button must be present');

  const guard = clientFile('src/components/ProtectedRoute.jsx');
  assert.ok(!guard.includes('isAuthed'), 'the route guard must not consult the removed token');
  assert.ok(guard.includes('isAdmin'), 'the route guard must still check the Discord admin flag');
});
