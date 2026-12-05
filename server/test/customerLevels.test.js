// Customer-level (loyalty tier) system tests: eligible-stats math (net spend,
// partial refunds, excluded statuses), priority-aware tier resolution,
// settings-configured Discord role ids with env fallback, tier settings
// sanitization/validation, the admin progress report, and the DB-backed role
// sync including per-tier failure isolation. DB tests use a throwaway
// database and a FAKE guild (no Discord connection); they skip without MongoDB.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import User from '../models/User.js';
import SiteSettings from '../models/SiteSettings.js';
import {
  eligiblePaidStats,
  resolveTier,
  tiersByPriority,
  tierRoleIds,
  tierProgress,
  sanitizeTierInput,
  validateCustomerTiers,
  applyTierRoles,
} from '../lib/orderRoles.js';

// ---------- eligible financial data (pure) ----------

test('eligiblePaidStats counts only verified-paid, non-refunded orders', () => {
  const stats = eligiblePaidStats([
    { paymentStatus: 'paid', status: 'completed', amount: 100 }, // counts
    { paymentStatus: 'paid', status: 'in_progress', amount: 50 }, // counts
    { paymentStatus: 'pending', status: 'pending_payment', amount: 999 }, // pending → no
    { paymentStatus: 'failed', status: 'payment_failed', amount: 999 }, // failed → no
    { paymentStatus: 'cancelled', status: 'cancelled', amount: 999 }, // cancelled unpaid → no
    { paymentStatus: 'not_required', status: 'completed', amount: 999 }, // quote flow → no
    { paymentStatus: 'paid', status: 'refunded', amount: 999 }, // fully refunded → no
  ]);
  assert.deepEqual(stats, { paidOrders: 2, totalSpent: 150 });
});

test('eligiblePaidStats uses NET paid value for partial refunds', () => {
  const stats = eligiblePaidStats([
    { paymentStatus: 'paid', status: 'completed', amount: 100, refundedAmount: 30 },
    { paymentStatus: 'paid', status: 'completed', amount: 40, refundedAmount: 0 },
    // Over-refund can never go negative
    { paymentStatus: 'paid', status: 'completed', amount: 10, refundedAmount: 25 },
  ]);
  assert.deepEqual(stats, { paidOrders: 3, totalSpent: 110 });
});

test('discounted paid orders count their actual charged amount', () => {
  // `amount` is the post-discount charge (pricing.finalPrice) — a 100→60
  // discounted order contributes 60, not 100
  const stats = eligiblePaidStats([
    { paymentStatus: 'paid', status: 'completed', amount: 60 },
  ]);
  assert.equal(stats.totalSpent, 60);
});

// ---------- priority-aware resolution ----------

test('tiersByPriority falls back to regular<premium<vip and honors overrides', () => {
  assert.deepEqual(tiersByPriority({}), ['vip', 'premium', 'regular']);
  const flipped = {
    regular: { priority: 9 },
    premium: { priority: 5 },
    vip: { priority: 1 },
  };
  assert.deepEqual(tiersByPriority(flipped), ['regular', 'premium', 'vip']);
});

test('resolveTier returns the highest-priority earned tier', () => {
  const tiers = {
    regular: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 10 },
    premium: { enabled: true, minimumPaidOrders: 3, minimumTotalSpent: 100 },
    vip: { enabled: true, minimumPaidOrders: 10, minimumTotalSpent: 1000 },
  };
  assert.equal(resolveTier(tiers, { paidOrders: 5, totalSpent: 500 }), 'premium');
  // Custom priorities flip the hierarchy
  const flipped = {
    regular: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 0, priority: 30 },
    premium: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 0, priority: 20 },
    vip: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 0, priority: 10 },
  };
  assert.equal(resolveTier(flipped, { paidOrders: 1, totalSpent: 0 }), 'regular');
});

test('zero thresholds mean "no requirement on that dimension"', () => {
  const tiers = {
    regular: { enabled: true, minimumPaidOrders: 0, minimumTotalSpent: 0 },
  };
  // Both thresholds 0 → every customer qualifies (documented behavior)
  assert.equal(resolveTier(tiers, { paidOrders: 0, totalSpent: 0 }), 'regular');
  // One threshold 0 → only the other one gates
  tiers.regular.minimumPaidOrders = 2;
  assert.equal(resolveTier(tiers, { paidOrders: 1, totalSpent: 99999 }), null);
  assert.equal(resolveTier(tiers, { paidOrders: 2, totalSpent: 0 }), 'regular');
});

// ---------- role id resolution ----------

test('tierRoleIds: settings roleId wins, env is the fallback, junk is ignored', () => {
  const env = {
    DISCORD_REGULAR_CUSTOMER_ROLE_ID: '11111111111111111',
    DISCORD_PREMIUM_CUSTOMER_ROLE_ID: '22222222222222222',
    DISCORD_VIP_CUSTOMER_ROLE_ID: '',
  };
  const ids = tierRoleIds(
    {
      regular: { roleId: '99999999999999999' }, // valid snowflake → wins
      premium: { roleId: 'not-a-snowflake' }, // invalid → env fallback
      vip: { roleId: '' }, // empty → env fallback ('')
    },
    env
  );
  assert.deepEqual(ids, {
    regular: '99999999999999999',
    premium: '22222222222222222',
    vip: '',
  });
});

// ---------- settings sanitization / validation ----------

test('sanitizeTierInput rejects negative thresholds and malformed role ids', () => {
  assert.ok(sanitizeTierInput({ minimumPaidOrders: -1 }, 'regular').error);
  assert.ok(sanitizeTierInput({ minimumTotalSpent: -0.01 }, 'regular').error);
  assert.ok(sanitizeTierInput({ minimumPaidOrders: 'abc' }, 'regular').error);
  assert.ok(sanitizeTierInput({ roleId: '123' }, 'regular').error);
  assert.ok(sanitizeTierInput({ roleId: 'javascript:x' }, 'regular').error);
});

test('sanitizeTierInput normalizes a full tier', () => {
  const { error, value } = sanitizeTierInput(
    {
      enabled: 1,
      displayName: '  ذهبي  ',
      description: ' وصف ',
      roleId: ' 123456789012345678 ',
      minimumPaidOrders: '3.9',
      minimumTotalSpent: '150.5',
      currency: 'usd',
      priority: '7',
      badgeColor: 'gold',
    },
    'premium'
  );
  assert.equal(error, undefined);
  assert.deepEqual(value, {
    enabled: true,
    displayName: 'ذهبي',
    description: 'وصف',
    roleId: '123456789012345678',
    minimumPaidOrders: 3,
    minimumTotalSpent: 150.5,
    currency: 'usd',
    priority: 7,
    badgeColor: 'gold',
  });
  // Missing priority falls back to the tier's default rank
  assert.equal(sanitizeTierInput({}, 'vip').value.priority, 3);
});

test('validateCustomerTiers rejects duplicate Discord role ids', () => {
  const dup = validateCustomerTiers({
    regular: { roleId: '123456789012345678' },
    premium: { roleId: '123456789012345678' },
    vip: { roleId: '' },
  });
  assert.ok(dup.error);
  const ok = validateCustomerTiers({
    regular: { roleId: '123456789012345678' },
    premium: { roleId: '876543210987654321' },
    vip: { roleId: '' },
  });
  assert.equal(ok.error, undefined);
});

test('validateCustomerTiers warns when a higher tier has lower thresholds', () => {
  const verdict = validateCustomerTiers({
    regular: { enabled: true, minimumPaidOrders: 5, minimumTotalSpent: 500, priority: 1 },
    premium: { enabled: true, minimumPaidOrders: 2, minimumTotalSpent: 100, priority: 2 },
    vip: { enabled: false },
  });
  assert.equal(verdict.error, undefined);
  assert.equal(verdict.warnings.length, 1);
  // Sane ordering → no warnings
  const clean = validateCustomerTiers({
    regular: { enabled: true, minimumPaidOrders: 1, minimumTotalSpent: 10, priority: 1 },
    premium: { enabled: true, minimumPaidOrders: 3, minimumTotalSpent: 100, priority: 2 },
    vip: { enabled: true, minimumPaidOrders: 5, minimumTotalSpent: 500, priority: 3 },
  });
  assert.deepEqual(clean.warnings, []);
});

// ---------- admin progress report (pure) ----------

test('tierProgress reports current tier, next tier and missing requirements', () => {
  const tiers = {
    regular: { enabled: true, displayName: 'عادي', minimumPaidOrders: 1, minimumTotalSpent: 10 },
    premium: { enabled: true, displayName: 'مميز', minimumPaidOrders: 3, minimumTotalSpent: 100 },
    vip: { enabled: false, minimumPaidOrders: 10, minimumTotalSpent: 1000 },
  };
  const report = tierProgress(tiers, { paidOrders: 1, totalSpent: 40 }, {});
  assert.equal(report.current, 'regular');
  assert.equal(report.next.key, 'premium');
  assert.equal(report.next.missingOrders, 2);
  assert.equal(report.next.missingSpent, 60);
  // levels are ordered lowest → highest for display
  assert.deepEqual(report.levels.map((l) => l.key), ['regular', 'premium', 'vip']);
  // a disabled tier is never proposed as "next"
  const maxed = tierProgress(tiers, { paidOrders: 50, totalSpent: 5000 }, {});
  assert.equal(maxed.current, 'premium');
  assert.equal(maxed.next, null);
});

// ---------- DB-backed sync (fake guild, throwaway DB) ----------

const TEST_URI =
  process.env.TEST_MONGO_URI_LEVELS || 'mongodb://127.0.0.1:27017/lightstore_test_levels';

let connected = false;
try {
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
  await mongoose.connection.db.dropDatabase();
  connected = true;
} catch {
  // MongoDB unavailable — DB-backed tests below self-skip
}
const skip = !connected && 'MongoDB not reachable — customer-level DB tests skipped';

test.after(async () => {
  if (connected) await mongoose.disconnect();
});

// Settings-configured role ids (env vars intentionally left unset here)
const R = { regular: '90000000000000000001', premium: '90000000000000000002', vip: '90000000000000000003' };

function makeGuild(memberRoleIds = [], { memberExists = true, failingRoleIds = [] } = {}) {
  const roleSet = new Set(memberRoleIds);
  const failing = new Set(failingRoleIds);
  const member = {
    id: 'discord-user-levels',
    roles: {
      cache: { has: (id) => roleSet.has(id) },
      add: async (id) => {
        if (failing.has(id)) throw new Error('Unknown Role');
        roleSet.add(id);
      },
      remove: async (id) => {
        if (failing.has(id)) throw new Error('Unknown Role');
        roleSet.delete(id);
      },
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
async function makePaidOrder(user, amount, overrides = {}) {
  seq += 1;
  return Order.create({
    orderNumber: `LS-2026-8${String(seq).padStart(5, '0')}`,
    user: user._id,
    service: new mongoose.Types.ObjectId(),
    serviceSnapshot: { title: 'خدمة اختبار مستويات' },
    status: 'completed',
    paymentStatus: 'paid',
    amount,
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

async function tierSettings(overrides = {}) {
  const settings = await SiteSettings.getSingleton();
  settings.customerTiers = {
    regular: {
      enabled: true, displayName: 'Regular', roleId: R.regular,
      minimumPaidOrders: 1, minimumTotalSpent: 50, priority: 1,
    },
    premium: {
      enabled: true, displayName: 'Premium', roleId: R.premium,
      minimumPaidOrders: 2, minimumTotalSpent: 150, priority: 2,
    },
    vip: {
      enabled: true, displayName: 'VIP', roleId: R.vip,
      minimumPaidOrders: 4, minimumTotalSpent: 500, priority: 3,
    },
    ...overrides,
  };
  await settings.save();
  return settings;
}

test('upgrade grants only the highest earned settings-configured role and removes lower ones', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-1', username: 'levels1' });
  await makePaidOrder(user, 100);
  await makePaidOrder(user, 100);
  const settings = await tierSettings();
  const guild = makeGuild([R.regular]); // carried the lower tier before

  const result = await applyTierRoles(user, { guild, settings });
  assert.equal(result.done, true);
  assert.equal(result.target, 'premium');
  assert.ok(guild._roles.has(R.premium), 'premium granted');
  assert.ok(!guild._roles.has(R.regular), 'lower tier removed on upgrade');
  assert.ok(!guild._roles.has(R.vip), 'vip not earned');
  assert.deepEqual(result.failures, []);
});

test('partial refund reduces net spend and downgrades the tier', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-2', username: 'levels2' });
  await makePaidOrder(user, 100);
  const big = await makePaidOrder(user, 100);
  const settings = await tierSettings();
  const guild = makeGuild([R.premium]);

  // 200 net → premium. Refund 100 of one order → net 100 → only regular.
  big.refundedAmount = 100;
  await big.save({ validateModifiedOnly: true });

  const result = await applyTierRoles(user, { guild, settings });
  assert.equal(result.target, 'regular');
  assert.ok(guild._roles.has(R.regular), 'downgraded to regular');
  assert.ok(!guild._roles.has(R.premium), 'premium removed after partial refund');
  assert.equal(result.stats.totalSpent, 100);
  assert.equal(result.stats.paidOrders, 2, 'partially refunded order still counts as paid');
});

test('fully refunded orders drop out of both count and spend', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-3', username: 'levels3' });
  await makePaidOrder(user, 100);
  await makePaidOrder(user, 100, { status: 'refunded', refundedAmount: 100 });
  const settings = await tierSettings();
  const guild = makeGuild();

  const result = await applyTierRoles(user, { guild, settings });
  assert.deepEqual(result.stats, { paidOrders: 1, totalSpent: 100 });
  assert.equal(result.target, 'regular');
});

test('a deleted Discord role fails safe: other tiers still sync', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-4', username: 'levels4' });
  await makePaidOrder(user, 100);
  await makePaidOrder(user, 100);
  const settings = await tierSettings();
  // The lower tier's role was deleted in Discord — removing it throws
  const guild = makeGuild([R.regular], { failingRoleIds: [R.regular] });

  const result = await applyTierRoles(user, { guild, settings });
  assert.equal(result.done, true, 'sync completes despite the broken role');
  assert.ok(guild._roles.has(R.premium), 'earned tier still granted');
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].key, 'regular');
});

test('missing guild member and disabled config fail safe', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-5', username: 'levels5' });
  await makePaidOrder(user, 100);
  const settings = await tierSettings();

  const gone = await applyTierRoles(user, {
    guild: makeGuild([], { memberExists: false }),
    settings,
  });
  assert.deepEqual({ done: gone.done, reason: gone.reason }, { done: false, reason: 'not-in-guild' });

  settings.customerTiers.regular.enabled = false;
  settings.customerTiers.premium.enabled = false;
  settings.customerTiers.vip.enabled = false;
  const disabled = await applyTierRoles(user, { guild: makeGuild(), settings });
  assert.deepEqual({ done: disabled.done, reason: disabled.reason }, { done: false, reason: 'disabled' });
});

test('order schema: refundedAmount defaults to 0 and rejects negatives', { skip }, async () => {
  const user = await User.create({ discordId: 'du-levels-6', username: 'levels6' });
  const order = await makePaidOrder(user, 10);
  assert.equal(order.refundedAmount, 0);
  order.refundedAmount = -5;
  await assert.rejects(order.save({ validateModifiedOnly: true }));
});
