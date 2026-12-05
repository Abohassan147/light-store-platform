// Order↔Discord role lifecycle tests (lib/orderRoles.js + grantServiceRole).
// Pure decision tests need nothing; the lifecycle tests run against a
// throwaway MongoDB with a FAKE guild object (no Discord connection is ever
// made — the bot is disabled in the test env). Skip DB tests without MongoDB.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import User from '../models/User.js';
import SiteSettings from '../models/SiteSettings.js';
import {
  AWAITING_STATUSES,
  hasOtherAwaitingOrders,
  hasOtherPaidOrders,
  resolveTier,
  lifecycleRoleIds,
  grantPendingRole,
  syncPendingRole,
  applyPaidRoles,
  removeRefundRoles,
  syncUserRoles,
} from '../lib/orderRoles.js';
import { grantServiceRole } from '../lib/orderTickets.js';

// ---------- pure decision helpers ----------

test('awaiting = quote_requested or pending_payment, excluding the order itself', () => {
  assert.deepEqual(AWAITING_STATUSES, ['quote_requested', 'pending_payment']);
  const orders = [
    { _id: 'a', status: 'pending_payment' },
    { _id: 'b', status: 'completed' },
  ];
  assert.equal(hasOtherAwaitingOrders(orders, 'a'), false); // only itself awaits
  assert.equal(hasOtherAwaitingOrders(orders, 'b'), true);
  assert.equal(hasOtherAwaitingOrders([], 'a'), false);
});

test('paid-active = paid AND not refunded', () => {
  const orders = [
    { _id: 'a', paymentStatus: 'paid', status: 'refunded' },
    { _id: 'b', paymentStatus: 'paid', status: 'completed' },
  ];
  assert.equal(hasOtherPaidOrders(orders, 'b'), false); // a is refunded
  assert.equal(hasOtherPaidOrders(orders, 'a'), true); // b still counts
});

test('tiers are disabled by default — resolveTier grants nothing', () => {
  assert.equal(resolveTier({}, { paidOrders: 100, totalSpent: 10000 }), null);
  assert.equal(
    resolveTier(
      { regular: { enabled: false, minimumPaidOrders: 0, minimumTotalSpent: 0 } },
      { paidOrders: 5, totalSpent: 500 }
    ),
    null
  );
});

test('resolveTier needs BOTH thresholds and returns the highest earned only', () => {
  const tiers = {
    regular: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 10 },
    premium: { enabled: true, minimumPaidOrders: 3, minimumTotalSpent: 100 },
    vip: { enabled: true, minimumPaidOrders: 10, minimumTotalSpent: 1000 },
  };
  assert.equal(resolveTier(tiers, { paidOrders: 1, totalSpent: 10 }), 'regular');
  assert.equal(resolveTier(tiers, { paidOrders: 3, totalSpent: 100 }), 'premium');
  assert.equal(resolveTier(tiers, { paidOrders: 10, totalSpent: 1000 }), 'vip');
  // orders enough for premium but spend only enough for regular → regular
  assert.equal(resolveTier(tiers, { paidOrders: 5, totalSpent: 50 }), 'regular');
  // a disabled vip can never be earned even with huge stats
  tiers.vip.enabled = false;
  assert.equal(resolveTier(tiers, { paidOrders: 99, totalSpent: 99999 }), 'premium');
});

test('lifecycleRoleIds reads the real env var names', () => {
  const ids = lifecycleRoleIds({
    DISCORD_PENDING_ORDER_ROLE_ID: 'p',
    DISCORD_CUSTOMER_ROLE_ID: 'c',
    DISCORD_PAID_CUSTOMER_ROLE_ID: 'pc',
    DISCORD_REGULAR_CUSTOMER_ROLE_ID: 'r',
    DISCORD_PREMIUM_CUSTOMER_ROLE_ID: 'pr',
    DISCORD_VIP_CUSTOMER_ROLE_ID: 'v',
  });
  assert.deepEqual(ids, { pending: 'p', customer: 'c', paidCustomer: 'pc', regular: 'r', premium: 'pr', vip: 'v' });
});

// ---------- DB-backed lifecycle (fake guild, throwaway DB) ----------

const TEST_URI =
  process.env.TEST_MONGO_URI_ROLES || 'mongodb://127.0.0.1:27017/lightstore_test_roles';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — DB-backed tests below self-skip
}
const skip = !connected && 'MongoDB not reachable — lifecycle tests skipped';

test.after(async () => {
  if (connected) await mongoose.disconnect();
});

// Role ids used by the fake guild + env (each test file is its own process)
const R = {
  pending: '9100', customer: '9200', paidCustomer: '9300',
  regular: '9400', premium: '9500', vip: '9600', service: '9700', service2: '9800',
};
process.env.DISCORD_PENDING_ORDER_ROLE_ID = R.pending;
process.env.DISCORD_CUSTOMER_ROLE_ID = R.customer;
process.env.DISCORD_PAID_CUSTOMER_ROLE_ID = R.paidCustomer;
process.env.DISCORD_REGULAR_CUSTOMER_ROLE_ID = R.regular;
process.env.DISCORD_PREMIUM_CUSTOMER_ROLE_ID = R.premium;
process.env.DISCORD_VIP_CUSTOMER_ROLE_ID = R.vip;

function makeGuild(memberRoleIds = [], { memberExists = true } = {}) {
  const roleSet = new Set(memberRoleIds);
  const member = {
    id: 'discord-user-1',
    roles: {
      cache: { has: (id) => roleSet.has(id) },
      add: async (id) => void roleSet.add(id),
      remove: async (id) => void roleSet.delete(id),
    },
  };
  return {
    _roles: roleSet,
    members: {
      fetch: async () => {
        if (!memberExists) throw new Error('Unknown Member');
        return member;
      },
    },
    roles: { cache: new Map() },
  };
}

let seq = 0;
async function makeOrder(user, overrides = {}) {
  seq += 1;
  return Order.create({
    orderNumber: `LS-2026-9${String(seq).padStart(5, '0')}`,
    user: user._id,
    service: new mongoose.Types.ObjectId(),
    serviceSnapshot: { title: 'خدمة اختبار', discordRoleId: '' },
    status: 'quote_requested',
    policyAcceptance: {
      acceptedTerms: true,
      acceptedRefundPolicy: true,
      termsVersion: 1,
      refundVersion: 1,
      acceptedAt: new Date(),
    },
    ...overrides,
  });
}

test('Pending Order is granted exactly once per order (atomic claim)', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester1', username: 'tester1' });
  const order = await makeOrder(user);
  const guild = makeGuild();

  const first = await grantPendingRole(order, user, { guild });
  assert.equal(first.done, true);
  assert.ok(guild._roles.has(R.pending));

  const second = await grantPendingRole(order, user, { guild });
  assert.equal(second.done, false);
  assert.equal(second.reason, 'already-claimed');

  const stored = await Order.findById(order._id);
  assert.equal(stored.discordPendingRoleGranted, true);
});

test('Pending Order survives while another order still awaits payment', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester2', username: 'tester2' });
  const orderA = await makeOrder(user, { status: 'pending_payment' });
  const orderB = await makeOrder(user, { status: 'pending_payment' });
  const guild = makeGuild([R.pending]);

  // Excluding A: B still awaits → the role is kept
  const kept = await syncPendingRole(user, { excludeOrderId: orderA._id, guild });
  assert.equal(kept.kept, true);
  assert.ok(guild._roles.has(R.pending));

  // B gets cancelled → nothing awaits → the role goes away
  orderB.status = 'cancelled';
  await orderB.save({ validateModifiedOnly: true });
  orderA.status = 'cancelled';
  await orderA.save({ validateModifiedOnly: true });
  const removed = await syncPendingRole(user, { guild });
  assert.equal(removed.done, true);
  assert.ok(!guild._roles.has(R.pending));
});

test('verified payment grants Customer + Paid Customer and clears Pending; duplicates are absorbed', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester3', username: 'tester3' });
  const order = await makeOrder(user, { status: 'paid', paymentStatus: 'paid', amount: 25 });
  const guild = makeGuild([R.pending]);

  const first = await applyPaidRoles(order, user, { guild });
  assert.equal(first.done, true);
  assert.ok(guild._roles.has(R.customer), 'Customer granted');
  assert.ok(guild._roles.has(R.paidCustomer), 'Paid Customer granted');
  assert.ok(!guild._roles.has(R.pending), 'Pending removed — no awaiting orders left');

  // Duplicate webhook delivery → atomic claim absorbs it, nothing repeats
  const second = await applyPaidRoles(order, user, { guild });
  assert.equal(second.done, false);
  assert.equal(second.reason, 'already-claimed');
});

test('service role: snapshot wins, duplicate webhook cannot double-grant', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester4', username: 'tester4' });
  const order = await makeOrder(user, {
    status: 'paid',
    paymentStatus: 'paid',
    serviceSnapshot: { title: 'خدمة برتبة', discordRoleId: R.service },
  });
  const guild = makeGuild();
  // Live service points at a DIFFERENT role — the snapshot must win
  const service = { title: 'خدمة برتبة', discordRoleId: R.service2, autoGrantRoleOnPayment: true };

  const first = await grantServiceRole(order, service, user, { guild });
  assert.equal(first.done, true);
  assert.equal(first.roleId, R.service);
  assert.ok(guild._roles.has(R.service), 'snapshot role granted');
  assert.ok(!guild._roles.has(R.service2), 'live service role NOT granted');

  const second = await grantServiceRole(order, service, user, { guild });
  assert.equal(second.done, false);
  assert.equal(second.reason, 'already-granted');
});

test('refund removes the order\'s snapshot role; Paid Customer survives another paid order', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester5', username: 'tester5' });
  const refunded = await makeOrder(user, {
    status: 'refunded',
    paymentStatus: 'paid',
    serviceSnapshot: { title: 'أ', discordRoleId: R.service },
  });
  // Another PAID order with a different service role keeps Paid Customer
  await makeOrder(user, {
    status: 'completed',
    paymentStatus: 'paid',
    amount: 30,
    serviceSnapshot: { title: 'ب', discordRoleId: R.service2 },
  });
  const guild = makeGuild([R.service, R.service2, R.customer, R.paidCustomer]);

  const result = await removeRefundRoles(refunded, user, { guild });
  assert.equal(result.done, true);
  assert.ok(!guild._roles.has(R.service), 'refunded order role removed');
  assert.ok(guild._roles.has(R.service2), 'other order role untouched');
  assert.ok(guild._roles.has(R.paidCustomer), 'Paid Customer kept — another paid order exists');
  assert.ok(guild._roles.has(R.customer), 'Customer never removed by refund');

  // Second click / second delivery → claim already taken
  const again = await removeRefundRoles(refunded, user, { guild });
  assert.equal(again.done, false);
  assert.equal(again.reason, 'already-claimed');
});

test('refund removes Paid Customer when it was the only paid order', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester6', username: 'tester6' });
  const refunded = await makeOrder(user, {
    status: 'refunded',
    paymentStatus: 'paid',
    serviceSnapshot: { title: 'أ', discordRoleId: R.service },
  });
  const guild = makeGuild([R.service, R.customer, R.paidCustomer]);

  const result = await removeRefundRoles(refunded, user, { guild });
  assert.equal(result.done, true);
  assert.ok(!guild._roles.has(R.service));
  assert.ok(!guild._roles.has(R.paidCustomer), 'no other paid order → Paid Customer removed');
  assert.ok(guild._roles.has(R.customer), 'Customer still kept');
});

test('admin full re-sync is safe to run repeatedly', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester7', username: 'tester7' });
  await makeOrder(user, { status: 'completed', paymentStatus: 'paid', amount: 10 });
  const guild = makeGuild([R.pending]); // stale pending left over

  const first = await syncUserRoles(user, { guild });
  assert.equal(first.done, true);
  assert.ok(!guild._roles.has(R.pending), 'stale pending cleaned');
  assert.ok(guild._roles.has(R.customer));
  assert.ok(guild._roles.has(R.paidCustomer));

  const second = await syncUserRoles(user, { guild });
  assert.equal(second.done, true);
  assert.equal(second.changes.length, 0, 'second run changes nothing');
});

test('tier roles: highest earned only, lower removed, disabled tiers untouched', { skip }, async () => {
  const user = await User.create({ discordId: 'du-tester8', username: 'tester8' });
  await makeOrder(user, { status: 'completed', paymentStatus: 'paid', amount: 150 });
  await makeOrder(user, { status: 'completed', paymentStatus: 'paid', amount: 150 });
  const settings = await SiteSettings.getSingleton();
  settings.customerTiers = {
    regular: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 50 },
    premium: { enabled: true, minimumPaidOrders: 2, minimumTotalSpent: 200 },
    vip: { enabled: false, minimumPaidOrders: 3, minimumTotalSpent: 1000 },
  };
  await settings.save();

  // User currently carries regular + (wrongly) vip; earns premium
  const guild = makeGuild([R.regular, R.vip]);
  const { applyTierRoles } = await import('../lib/orderRoles.js');
  const result = await applyTierRoles(user, { guild });
  assert.equal(result.done, true);
  assert.equal(result.target, 'premium');
  assert.ok(guild._roles.has(R.premium), 'premium granted');
  assert.ok(!guild._roles.has(R.regular), 'lower tier removed');
  assert.ok(guild._roles.has(R.vip), 'DISABLED vip tier is never touched');
});

// ---------- fail-safety without the bot ----------

test('role flows fail safe when the bot is unavailable (no throw, order unaffected)', async () => {
  // No injected guild + bot disabled in tests → clean early return
  const fakeOrder = { _id: new mongoose.Types.ObjectId(), orderNumber: 'LS-X' };
  const fakeUser = { _id: new mongoose.Types.ObjectId(), discordId: '123' };
  assert.deepEqual((await grantPendingRole(fakeOrder, fakeUser)).done, false);
  assert.deepEqual((await applyPaidRoles(fakeOrder, fakeUser)).done, false);
  assert.deepEqual((await removeRefundRoles(fakeOrder, fakeUser)).done, false);
  assert.deepEqual((await syncUserRoles(fakeUser)).done, false);
});
