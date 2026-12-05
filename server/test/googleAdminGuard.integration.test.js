// Integration test for the no-Discord admin guard: an account with no linked
// discordId must NEVER pass requireAdmin/requireTicketStaff — even with a
// stray role:'admin' in MongoDB while the bot is down (the fallback rule that
// WOULD have accepted it).
//
// Throwaway local DB; self-skips when MongoDB is unreachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
// Ensure the live role check is unavailable → the fallback path is what runs
delete process.env.DISCORD_ADMIN_ROLE_ID;

const { default: User } = await import('../models/User.js');
const { requireAdmin, requireTicketStaff } = await import('../middleware/auth.js');

const TEST_URI =
  process.env.TEST_MONGO_URI_GUARD || 'mongodb://127.0.0.1:27017/lightstore_test_googleguard';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — tests self-skip
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

function fakeReqRes(user) {
  const token = jwt.sign({ uid: user._id, type: 'user' }, process.env.JWT_SECRET);
  const req = { headers: {}, cookies: { ls_user: token }, method: 'GET', originalUrl: '/api/admin/x' };
  const out = { status: null, body: null, nexted: false };
  const res = {
    status(code) {
      out.status = code;
      return this;
    },
    json(body) {
      out.body = body;
      return this;
    },
  };
  const next = () => {
    out.nexted = true;
  };
  return { req, res, next, out };
}

test('google-only user with role:"admin" is denied by requireAdmin', { skip }, async () => {
  const user = await User.create({ googleId: 'g-guard-1', role: 'admin', username: 'g' });
  const { req, res, next, out } = fakeReqRes(user);
  await requireAdmin(req, res, next);
  assert.equal(out.nexted, false);
  assert.equal(out.status, 403);
});

test('google-only user with role:"admin" is denied by requireTicketStaff', { skip }, async () => {
  const user = await User.create({ googleId: 'g-guard-2', role: 'admin', username: 'g' });
  const { req, res, next, out } = fakeReqRes(user);
  await requireTicketStaff(req, res, next);
  assert.equal(out.nexted, false);
  assert.equal(out.status, 403);
});

test('discord user with role:"admin" still passes the fallback (bot down)', { skip }, async () => {
  const user = await User.create({ discordId: 'd-guard-1', role: 'admin', username: 'd' });
  const { req, res, next, out } = fakeReqRes(user);
  await requireAdmin(req, res, next);
  assert.equal(out.nexted, true, JSON.stringify(out.body));
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
