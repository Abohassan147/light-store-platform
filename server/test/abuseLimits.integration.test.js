// Integration tests for the per-customer abuse gate: the counting caps and
// the atomic cooldown claim that POST /api/orders relies on. Runs against a
// THROWAWAY local database (lightstore_test) and skips cleanly when MongoDB
// is not reachable — same discipline as coupons.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { checkOrderAbuseLimits, resolveAbuseLimits } from '../lib/abuseLimits.js';

// Own throwaway DB (not lightstore_test) so parallel test files never race
const TEST_URI = process.env.TEST_MONGO_URI_ABUSE || 'mongodb://127.0.0.1:27017/lightstore_test_abuse';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — every test below self-skips
}

const skip = !connected && 'MongoDB not reachable — integration tests skipped';

// The Discord side always reports 0 here: countOpenPanelTickets fails open
// when the bot is unconfigured, which is exactly the state of this test run.
const limits = resolveAbuseLimits({});

let seq = 0;
const freshUser = () => new mongoose.Types.ObjectId();

const makeOrder = (user, overrides = {}) =>
  Order.create({
    orderNumber: `ABU-${Date.now()}-${(seq += 1)}`,
    user,
    service: new mongoose.Types.ObjectId(),
    status: 'pending_payment',
    paymentProvider: 'stripe',
    paymentStatus: 'pending',
    amount: 10,
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...overrides,
  });

test('a customer with no history passes every check', { skip }, async () => {
  const gate = await checkOrderAbuseLimits({ userId: freshUser(), limits });
  assert.equal(gate.ok, true);
});

test('unpaid orders below the cap still pass', { skip }, async () => {
  const user = freshUser();
  await makeOrder(user);
  await makeOrder(user);
  const gate = await checkOrderAbuseLimits({ userId: user, limits });
  assert.equal(gate.ok, true);
});

test('the unpaid-order cap blocks with actionable Arabic advice', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 3; i += 1) await makeOrder(user);

  const gate = await checkOrderAbuseLimits({ userId: user, limits });
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'pending_orders');
  assert.equal(gate.status, 400); // state-shaped: the customer must go act
  assert.match(gate.message, /غير مدفوعة/);
  assert.match(gate.message, /طلباتي/); // tells them WHERE to fix it
});

test('open quote requests count toward the same cap, with their own message', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 3; i += 1) {
    await makeOrder(user, {
      status: 'quote_requested',
      paymentProvider: 'none',
      paymentStatus: 'not_required',
      amount: 0,
    });
  }

  const gate = await checkOrderAbuseLimits({ userId: user, limits });
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'open_quotes');
  assert.match(gate.message, /تسعير/);
});

test('failed payments hold a slot — they keep a ticket and can be retried', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 3; i += 1) {
    await makeOrder(user, { status: 'payment_failed', paymentStatus: 'failed' });
  }
  const gate = await checkOrderAbuseLimits({ userId: user, limits });
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'pending_orders');
});

test('cancelled orders do NOT hold a slot — the customer walked away', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 3; i += 1) {
    await makeOrder(user, { status: 'cancelled', paymentStatus: 'cancelled' });
  }
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits })).ok, true);
});

test('finished orders release the slot', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 3; i += 1) {
    await makeOrder(user, { status: 'completed', paymentStatus: 'paid' });
  }
  const gate = await checkOrderAbuseLimits({ userId: user, limits });
  assert.equal(gate.ok, true);
});

test('one customer hitting the cap never blocks another', { skip }, async () => {
  const blocked = freshUser();
  const innocent = freshUser();
  for (let i = 0; i < 3; i += 1) await makeOrder(blocked);

  assert.equal((await checkOrderAbuseLimits({ userId: blocked, limits })).ok, false);
  assert.equal((await checkOrderAbuseLimits({ userId: innocent, limits })).ok, true);
});

test('the rolling 24h cap is rate-shaped (429) and ignores older orders', { skip }, async () => {
  const user = freshUser();
  const dayLimits = { ...limits, maxPendingOrders: 0, maxOpenTickets: 0, maxOrdersPerDay: 10 };

  // 10 paid orders today — they don't hold a pending slot, but they do count
  for (let i = 0; i < 10; i += 1) {
    await makeOrder(user, { status: 'completed', paymentStatus: 'paid' });
  }
  const gate = await checkOrderAbuseLimits({ userId: user, limits: dayLimits });
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'daily_orders');
  assert.equal(gate.status, 429);

  // Backdate them past the window: the customer is free again, with no cron.
  // Straight through the driver — Mongoose's timestamps plugin strips
  // createdAt out of an update, which is correct everywhere except here.
  await Order.collection.updateMany(
    { user },
    { $set: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } }
  );
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits: dayLimits })).ok, true);
});

test('a limit of 0 disables that dimension entirely', { skip }, async () => {
  const user = freshUser();
  for (let i = 0; i < 5; i += 1) await makeOrder(user);
  const off = { maxOpenTickets: 0, maxPendingOrders: 0, orderCooldownSeconds: 0, maxOrdersPerDay: 0 };
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits: off })).ok, true);
});

test('open ORDER tickets count, and a closed one frees the slot', { skip }, async () => {
  const user = freshUser();
  const ticketLimits = { ...limits, maxPendingOrders: 0, maxOrdersPerDay: 0, maxOpenTickets: 3 };

  const withTicket = (extra = {}) =>
    makeOrder(user, {
      status: 'paid',
      paymentStatus: 'paid',
      discordTicketChannelId: `chan-${(seq += 1)}`,
      ...extra,
    });

  await withTicket();
  await withTicket();
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits: ticketLimits })).ok, true);

  const third = await withTicket();
  const gate = await checkOrderAbuseLimits({ userId: user, limits: ticketLimits });
  assert.equal(gate.ok, false);
  assert.equal(gate.code, 'open_tickets');
  assert.match(gate.message, /تذاكر أو محادثات مفتوحة/);

  third.ticketClosedAt = new Date();
  await third.save({ validateModifiedOnly: true });
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits: ticketLimits })).ok, true);
});

test('a completed order whose channel was deleted by hand does not hold a slot forever', { skip }, async () => {
  const user = freshUser();
  const ticketLimits = { ...limits, maxPendingOrders: 0, maxOrdersPerDay: 0, maxOpenTickets: 1 };
  await makeOrder(user, {
    status: 'completed',
    paymentStatus: 'paid',
    discordTicketChannelId: 'stale-channel',
    ticketClosedAt: null,
  });
  assert.equal((await checkOrderAbuseLimits({ userId: user, limits: ticketLimits })).ok, true);
});

// --- The atomic claim from routes/orders.js ---
// Reproduced here rather than imported because it is three lines inline in the
// handler; what matters is that the QUERY is race-proof.
const claimOrderSlot = (userId, cooldownMs) =>
  User.findOneAndUpdate(
    {
      _id: userId,
      $or: [{ lastOrderAt: null }, { lastOrderAt: { $lte: new Date(Date.now() - cooldownMs) } }],
    },
    { $set: { lastOrderAt: new Date() } }
  ).select('lastOrderAt');

test('five parallel submissions produce exactly one winner', { skip }, async () => {
  const user = await User.create({ discordId: `d-${Date.now()}-${(seq += 1)}` });

  const results = await Promise.all([1, 2, 3, 4, 5].map(() => claimOrderSlot(user._id, 60_000)));
  assert.equal(results.filter(Boolean).length, 1, 'exactly one tab may win the claim');

  // The winner saw the pre-update value (null for a first-time customer),
  // which is what makes the release path able to restore it
  const winner = results.find(Boolean);
  assert.equal(winner.lastOrderAt, null);
  assert.ok((await User.findById(user._id)).lastOrderAt instanceof Date);
});

test('releasing the claim lets the customer retry immediately', { skip }, async () => {
  const user = await User.create({
    discordId: `d-${Date.now()}-${(seq += 1)}`,
    lastOrderAt: new Date(Date.now() - 10 * 60 * 1000),
  });
  const previous = user.lastOrderAt;

  const claim = await claimOrderSlot(user._id, 60_000);
  assert.ok(claim, 'the cooldown had elapsed, so the claim succeeds');
  assert.equal(claim.lastOrderAt.getTime(), previous.getTime());

  // A second attempt is refused while the claim is held...
  assert.equal(await claimOrderSlot(user._id, 60_000), null);

  // ...until the failure path restores the previous value
  await User.updateOne({ _id: user._id }, { $set: { lastOrderAt: claim.lastOrderAt } });
  assert.ok(await claimOrderSlot(user._id, 60_000));
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
