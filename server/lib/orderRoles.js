import Order from '../models/Order.js';
import Service from '../models/Service.js';
import SiteSettings from '../models/SiteSettings.js';
import { botReady, getGuild } from './discordBot.js';
import { COLORS, logRoleEvent, logRoleBundle, logError } from './discordLog.js';
import { netPaidAmount } from './orderStats.js';

// Customer-lifecycle Discord roles: Pending Order on creation, Customer +
// Paid Customer + the service role after a VERIFIED payment, conditional
// removals on cancel/refund, and the admin-configurable loyalty tiers.
//
// Every entry point here is fail-safe (never throws, never rejects) and
// idempotent: atomic order-flag claims stop duplicate webhook deliveries,
// and every Discord mutation skips roles the member already has/lacks.
// All role ids come from env — nothing is hardcoded.
//
// The `guild` option on the action functions exists for tests (a fake guild
// object); production callers omit it and the live guild is used.

// ---------- pure decision helpers (unit-tested, no I/O) ----------

// An order still "awaiting" keeps the Pending Order role alive
export const AWAITING_STATUSES = ['quote_requested', 'pending_payment'];

export function hasOtherAwaitingOrders(orders = [], excludeOrderId = '') {
  const exclude = String(excludeOrderId || '');
  return orders.some(
    (o) => String(o._id) !== exclude && AWAITING_STATUSES.includes(o.status)
  );
}

// Paid and not refunded — the population that keeps Paid Customer and feeds
// the loyalty tiers
export const isPaidActive = (o) => o.paymentStatus === 'paid' && o.status !== 'refunded';

export function hasOtherPaidOrders(orders = [], excludeOrderId = '') {
  const exclude = String(excludeOrderId || '');
  return orders.some((o) => String(o._id) !== exclude && isPaidActive(o));
}

// Tier-eligible stats from a user's orders. Counts each verified-paid,
// non-refunded order exactly once; pending/failed/cancelled payments never
// count; a fully refunded order (status 'refunded') is excluded entirely;
// partial refunds reduce the counted spend to the NET paid value
// (amount - refundedAmount, never below 0). `amount` is already the actual
// charge after every discount (service discount, coupon, manual).
export function eligiblePaidStats(orders = []) {
  const paid = orders.filter(isPaidActive);
  return {
    paidOrders: paid.length,
    totalSpent: paid.reduce((sum, o) => sum + netPaidAmount(o), 0),
  };
}

export const TIER_KEYS = ['regular', 'premium', 'vip'];
const DEFAULT_TIER_PRIORITY = { regular: 1, premium: 2, vip: 3 };

export function tierPriority(tiers = {}, key) {
  const p = Number(tiers[key]?.priority);
  return Number.isFinite(p) ? p : DEFAULT_TIER_PRIORITY[key] ?? 0;
}

// Tier keys ordered highest priority first (stable regular<premium<vip
// defaults for settings documents saved before priority existed)
export function tiersByPriority(tiers = {}) {
  return [...TIER_KEYS].sort((a, b) => tierPriority(tiers, b) - tierPriority(tiers, a));
}

// A tier is earned only when BOTH thresholds are satisfied. A threshold of 0
// (or unset) means "no requirement on that dimension" — 0 always passes. A
// disabled tier can never be earned.
export function tierEarned(t, { paidOrders = 0, totalSpent = 0 } = {}) {
  return (
    !!t?.enabled &&
    paidOrders >= (Number(t.minimumPaidOrders) || 0) &&
    totalSpent >= (Number(t.minimumTotalSpent) || 0)
  );
}

// Highest-priority earned tier only
export function resolveTier(tiers = {}, stats = {}) {
  for (const key of tiersByPriority(tiers)) {
    if (tierEarned(tiers[key], stats)) return key;
  }
  return null;
}

// Discord role id per tier: the admin-configured settings roleId wins, the
// legacy env var stays as the fallback so existing deployments keep working
export function tierRoleIds(tiers = {}, env = process.env) {
  const envIds = {
    regular: String(env.DISCORD_REGULAR_CUSTOMER_ROLE_ID || '').trim(),
    premium: String(env.DISCORD_PREMIUM_CUSTOMER_ROLE_ID || '').trim(),
    vip: String(env.DISCORD_VIP_CUSTOMER_ROLE_ID || '').trim(),
  };
  const out = {};
  for (const key of TIER_KEYS) {
    const configured = String(tiers[key]?.roleId || '').trim();
    out[key] = /^\d{17,20}$/.test(configured) ? configured : envIds[key];
  }
  return out;
}

// Per-tier progress report for the admin panel: what the customer has, what
// each tier requires, the current tier and the next one (with what's missing)
export function tierProgress(tiers = {}, stats = {}, env = process.env) {
  const ids = tierRoleIds(tiers, env);
  const current = resolveTier(tiers, stats);
  const ordered = tiersByPriority(tiers); // highest first
  const levels = ordered
    .map((key) => {
      const t = tiers[key] || {};
      const minOrders = Number(t.minimumPaidOrders) || 0;
      const minSpent = Number(t.minimumTotalSpent) || 0;
      return {
        key,
        displayName: t.displayName || key,
        description: t.description || '',
        enabled: !!t.enabled,
        roleId: ids[key] || '',
        priority: tierPriority(tiers, key),
        badgeColor: t.badgeColor || '',
        currency: t.currency || '',
        minimumPaidOrders: minOrders,
        minimumTotalSpent: minSpent,
        earned: tierEarned(t, stats),
        missingOrders: Math.max(0, minOrders - (stats.paidOrders || 0)),
        missingSpent: Math.max(0, minSpent - (stats.totalSpent || 0)),
      };
    })
    .reverse(); // lowest → highest for display
  const currentPriority = current ? tierPriority(tiers, current) : -Infinity;
  const next =
    levels.find((l) => l.enabled && !l.earned && l.priority > currentPriority) || null;
  return { stats, current, next, levels };
}

// ---------- customer-tier settings sanitization/validation (pure) ----------

const isSnowflake = (v) => /^\d{17,20}$/.test(v);

// One tier from raw admin input → clean stored shape, or a thrown-free
// { error } when the input is invalid (negative thresholds, malformed role id)
export function sanitizeTierInput(raw = {}, key) {
  const t = raw || {};
  const minOrders = Number(t.minimumPaidOrders ?? 0);
  const minSpent = Number(t.minimumTotalSpent ?? 0);
  if (!Number.isFinite(minOrders) || minOrders < 0 || !Number.isFinite(minSpent) || minSpent < 0) {
    return { error: `عتبات مستوى «${key}» يجب أن تكون أرقاماً غير سالبة` };
  }
  const roleId = String(t.roleId ?? '').trim();
  if (roleId && !isSnowflake(roleId)) {
    return { error: `معرّف رتبة Discord لمستوى «${key}» غير صالح — أدخل معرّف رقمي (17-20 خانة) أو اتركه فارغاً` };
  }
  const priority = Number(t.priority);
  return {
    value: {
      enabled: !!t.enabled,
      displayName: String(t.displayName ?? '').trim().slice(0, 100) || key,
      description: String(t.description ?? '').trim().slice(0, 300),
      roleId,
      minimumPaidOrders: Math.floor(minOrders),
      minimumTotalSpent: minSpent,
      currency: String(t.currency ?? '').trim().slice(0, 10),
      priority: Number.isFinite(priority) ? priority : DEFAULT_TIER_PRIORITY[key] ?? 0,
      badgeColor: String(t.badgeColor ?? '').trim().slice(0, 20),
    },
  };
}

// Cross-tier checks on the FULL (already sanitized) tiers object.
// Returns { error } for hard failures (duplicate role ids) and
// { warnings: [...] } for suspicious-but-allowed configs (threshold ordering
// that contradicts the priority ordering).
export function validateCustomerTiers(tiers = {}) {
  const seen = new Map();
  for (const key of TIER_KEYS) {
    const roleId = String(tiers[key]?.roleId || '').trim();
    if (!roleId) continue;
    if (seen.has(roleId)) {
      return {
        error: `معرّف رتبة Discord مكرر بين مستويي «${seen.get(roleId)}» و«${key}» — لكل مستوى رتبة مختلفة`,
      };
    }
    seen.set(roleId, key);
  }
  const warnings = [];
  const enabled = tiersByPriority(tiers).filter((k) => tiers[k]?.enabled).reverse(); // low → high
  for (let i = 1; i < enabled.length; i += 1) {
    const lower = tiers[enabled[i - 1]];
    const higher = tiers[enabled[i]];
    if (
      (Number(higher.minimumPaidOrders) || 0) < (Number(lower.minimumPaidOrders) || 0) ||
      (Number(higher.minimumTotalSpent) || 0) < (Number(lower.minimumTotalSpent) || 0)
    ) {
      warnings.push(
        `تحذير: عتبات مستوى «${higher.displayName || enabled[i]}» أقل من مستوى «${lower.displayName || enabled[i - 1]}» رغم أن أولويته أعلى — سيُمنح المستوى الأعلى مبكراً`
      );
    }
  }
  return { warnings };
}

export function lifecycleRoleIds(env = process.env) {
  return {
    pending: String(env.DISCORD_PENDING_ORDER_ROLE_ID || '').trim(),
    customer: String(env.DISCORD_CUSTOMER_ROLE_ID || '').trim(),
    paidCustomer: String(env.DISCORD_PAID_CUSTOMER_ROLE_ID || '').trim(),
    regular: String(env.DISCORD_REGULAR_CUSTOMER_ROLE_ID || '').trim(),
    premium: String(env.DISCORD_PREMIUM_CUSTOMER_ROLE_ID || '').trim(),
    vip: String(env.DISCORD_VIP_CUSTOMER_ROLE_ID || '').trim(),
  };
}

// ---------- low-level guarded mutations ----------

async function resolveGuild(injected) {
  if (injected) return injected;
  if (!botReady()) return null;
  return getGuild();
}

async function fetchMember(guild, discordId) {
  if (!guild || !discordId) return null;
  try {
    return await guild.members.fetch(discordId);
  } catch {
    return null;
  }
}

const roleName = (guild, roleId) => guild?.roles?.cache?.get?.(roleId)?.name || '';

// add/remove with already/absent short-circuit. Returns
// 'added' | 'removed' | 'already' | 'absent' | 'failed'
async function setRole(member, roleId, action, reason) {
  if (!roleId) return 'skipped';
  const has = member.roles.cache.has(roleId);
  try {
    if (action === 'add') {
      if (has) return 'already';
      await member.roles.add(roleId, reason);
      return 'added';
    }
    if (!has) return 'absent';
    await member.roles.remove(roleId, reason);
    return 'removed';
  } catch (err) {
    err._roleId = roleId;
    throw err;
  }
}

// One roles-log entry per ACTUAL change; failures always log.
// When a `bundle` array is passed the change is COLLECTED instead of sent, so
// a whole sync (Customer + Paid Customer + Pending + tiers) reaches Discord as
// ONE embed rather than five near-identical ones.
async function logRoleChange({
  order,
  guild,
  roleId,
  discordUserId,
  trigger,
  result,
  label,
  detail,
  bundle,
  action = 'added',
}) {
  if (bundle) {
    bundle.push({ label, roleId, action, ok: result !== 'failure', detail });
    return;
  }
  await logRoleEvent({
    result,
    order,
    serviceTitle: label || order?.serviceSnapshot?.title,
    roleId,
    roleName: roleName(guild, roleId),
    discordUserId,
    trigger,
    detail,
  });
}

// ---------- Pending Order (on order creation / cancellation) ----------

// Grants Pending Order once per order (atomic claim). Never fails the order.
export async function grantPendingRole(order, user, { guild: injectedGuild } = {}) {
  try {
    const { pending } = lifecycleRoleIds();
    if (!pending || !user?.discordId) return { done: false, reason: 'unconfigured' };
    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };

    // Atomic claim — a double submit can never grant (or log) twice
    const claim = await Order.findOneAndUpdate(
      { _id: order._id, discordPendingRoleGranted: { $ne: true } },
      { $set: { discordPendingRoleGranted: true } }
    );
    if (!claim) return { done: false, reason: 'already-claimed' };

    const member = await fetchMember(guild, user.discordId);
    if (!member) {
      await Order.updateOne(
        { _id: order._id },
        { $set: { discordPendingRoleGranted: false } }
      ).catch(() => {});
      await logRoleChange({
        order,
        guild,
        roleId: pending,
        discordUserId: user.discordId,
        trigger: 'تلقائي (عند إنشاء الطلب)',
        result: 'not_in_guild',
        label: 'Pending Order',
        detail: 'العميل خارج السيرفر — لم تُمنح رتبة Pending Order، سيُعاد عند المزامنة اليدوية',
      });
      return { done: false, notInGuild: true };
    }

    const result = await setRole(member, pending, 'add', `Order ${order.orderNumber} created`);
    // "The member already had the role" is not an event — it is the absence of
    // one. It used to post a 🔁 card in the roles channel on every repeat.
    if (result === 'added') {
      await logRoleChange({
        order,
        guild,
        roleId: pending,
        discordUserId: user.discordId,
        trigger: 'تلقائي (عند إنشاء الطلب)',
        result: 'success',
        label: 'Pending Order',
        action: 'added',
      });
    } else {
      console.log(`[roles] Pending Order already present for ${order.orderNumber} — nothing logged`);
    }
    return { done: true, result };
  } catch (err) {
    await Order.updateOne(
      { _id: order._id },
      { $set: { discordPendingRoleGranted: false } }
    ).catch(() => {});
    console.warn(`Pending role grant failed for ${order.orderNumber}:`, err.message);
    logRoleEvent({
      result: 'failure',
      order,
      roleId: err._roleId,
      discordUserId: user?.discordId,
      trigger: 'تلقائي (عند إنشاء الطلب)',
      detail: 'فشل منح Pending Order — التفاصيل التقنية في سجل الأخطاء',
    }).catch(() => {});
    logError({ module: 'lib/orderRoles.js', operation: 'grant pending role', err, ref: order.orderNumber }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}

// Removes Pending Order ONLY when the user has no awaiting orders left.
// Used after payment, after cancellation and by the admin sync action.
export async function syncPendingRole(user, { excludeOrderId = '', trigger = 'تلقائي', guild: injectedGuild, order, bundle } = {}) {
  try {
    const { pending } = lifecycleRoleIds();
    if (!pending || !user?.discordId) return { done: false, reason: 'unconfigured' };
    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };

    const orders = await Order.find({ user: user._id }).select('status').lean();
    const stillAwaiting = hasOtherAwaitingOrders(orders, excludeOrderId);
    if (stillAwaiting) return { done: true, kept: true };

    const member = await fetchMember(guild, user.discordId);
    if (!member) return { done: false, reason: 'not-in-guild' };

    const result = await setRole(member, pending, 'remove', 'No awaiting orders left');
    if (result === 'removed') {
      await logRoleChange({
        order,
        guild,
        roleId: pending,
        discordUserId: user.discordId,
        trigger,
        result: 'success',
        label: 'Pending Order',
        action: 'removed',
        detail: 'لا طلبات بانتظار الدفع لهذا العميل',
        bundle,
      });
    }
    return { done: true, result };
  } catch (err) {
    console.warn('Pending role sync failed:', err.message);
    logError({ module: 'lib/orderRoles.js', operation: 'sync pending role', err, ref: order?.orderNumber }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}

// ---------- loyalty tiers ----------

async function paidStats(userId) {
  const orders = await Order.find({ user: userId })
    .select('status paymentStatus amount refundedAmount amountUsd fxRate')
    .lean();
  return eligiblePaidStats(orders);
}

// Grants the single highest earned tier and removes the other (enabled,
// configured) tier roles. Disabled tiers are never touched at all, and only
// the tier roles themselves are ever mutated — nothing else on the member.
export async function applyTierRoles(user, { trigger = 'تلقائي', guild: injectedGuild, order, settings, bundle: outerBundle } = {}) {
  // Standalone calls report their own single bundled embed; when a caller
  // supplies a bundle the changes join ITS embed instead.
  const bundle = outerBundle || [];
  try {
    const conf = settings || (await SiteSettings.getSingleton());
    const tiers = conf.customerTiers || {};
    const tierIds = tierRoleIds(tiers);
    const anyEnabled = TIER_KEYS.some((k) => tiers[k]?.enabled && tierIds[k]);
    if (!anyEnabled || !user?.discordId) return { done: false, reason: 'disabled' };

    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };
    const member = await fetchMember(guild, user.discordId);
    if (!member) return { done: false, reason: 'not-in-guild' };

    const stats = await paidStats(user._id);
    const target = resolveTier(tiers, stats);

    const changes = [];
    const failures = [];
    for (const key of TIER_KEYS) {
      if (!tiers[key]?.enabled || !tierIds[key]) continue; // never touch disabled tiers
      const action = key === target ? 'add' : 'remove';
      try {
        const result = await setRole(member, tierIds[key], action, `Tier sync (${stats.paidOrders} paid, ${stats.totalSpent} spent)`);
        if (result === 'added' || result === 'removed') {
          changes.push({ key, result });
          await logRoleChange({
            order,
            guild,
            roleId: tierIds[key],
            discordUserId: user.discordId,
            trigger,
            result: 'success',
            label: `مستوى العملاء: ${tiers[key]?.displayName || key}`,
            action: result,
            detail: `الطلبات المدفوعة: ${stats.paidOrders} — صافي الإنفاق: ${stats.totalSpent}`,
            bundle,
          });
        }
      } catch (err) {
        // A deleted role / permission problem on ONE tier must not abort the
        // rest of the sync — record, log, continue
        failures.push({ key, message: err.message });
        logRoleChange({
          order,
          guild,
          roleId: tierIds[key],
          discordUserId: user.discordId,
          trigger,
          result: 'failure',
          label: `مستوى العملاء: ${tiers[key]?.displayName || key}`,
          action: action === 'add' ? 'added' : 'removed',
          detail: `فشل ${action === 'add' ? 'منح' : 'إزالة'} رتبة المستوى — تحقق أن الرتبة موجودة وأن للبوت صلاحية إدارتها`,
          bundle,
        }).catch(() => {});
        logError({ module: 'lib/orderRoles.js', operation: `tier role ${action} (${key})`, err, ref: order?.orderNumber }).catch(() => {});
      }
    }

    if (!outerBundle) {
      await logRoleBundle({
        title: '🏅 تحديث مستوى العميل',
        color: COLORS.info,
        order,
        discordUserId: user.discordId,
        trigger,
        entries: bundle,
      });
    }
    return { done: true, target, changes, failures, stats };
  } catch (err) {
    console.warn('Tier role sync failed:', err.message);
    logError({ module: 'lib/orderRoles.js', operation: 'apply tier roles', err, ref: order?.orderNumber }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}

// Admin explanation payload: eligible stats + per-tier progress for one user
export async function customerLevelReport(user, { settings } = {}) {
  const conf = settings || (await SiteSettings.getSingleton());
  const tiers = conf.customerTiers || {};
  const stats = await paidStats(user._id);
  return tierProgress(tiers, stats);
}

// ---------- paid bundle (verified payment only — called from onOrderPaid) ----------

// Customer + Paid Customer + pending cleanup + tier sync. The SERVICE role
// stays in orderTickets.onOrderPaid (its own atomic claim). Idempotent via
// the discordPaidRolesGranted claim; the claim is released on failure so a
// webhook redelivery or an admin retry can finish the job.
export async function applyPaidRoles(order, user, { trigger = 'تلقائي (بعد الدفع)', guild: injectedGuild } = {}) {
  try {
    const ids = lifecycleRoleIds();
    if (!user?.discordId) return { done: false, reason: 'no-discord-id' };
    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };

    const claim = await Order.findOneAndUpdate(
      { _id: order._id, discordPaidRolesGranted: { $ne: true } },
      { $set: { discordPaidRolesGranted: true } }
    );
    if (!claim) return { done: false, reason: 'already-claimed' };

    const member = await fetchMember(guild, user.discordId);
    if (!member) {
      await Order.updateOne(
        { _id: order._id },
        { $set: { discordPaidRolesGranted: false } }
      ).catch(() => {});
      await logRoleChange({
        order,
        guild,
        discordUserId: user.discordId,
        trigger,
        result: 'not_in_guild',
        label: 'Customer / Paid Customer',
        detail: 'العميل خارج السيرفر — لم تُمنح رتب الدفع، أعد المحاولة من لوحة الإدارة بعد انضمامه',
      });
      return { done: false, notInGuild: true };
    }

    // Every role touched by this payment is collected and reported as ONE
    // roles-log embed — this flow used to emit up to five separate cards
    const bundle = [];
    const granted = [];
    for (const [label, roleId] of [
      ['Customer', ids.customer],
      ['Paid Customer', ids.paidCustomer],
    ]) {
      if (!roleId) continue;
      const result = await setRole(member, roleId, 'add', `Verified payment — order ${order.orderNumber}`);
      granted.push({ label, roleId, result });
      if (result === 'added') {
        await logRoleChange({
          order,
          guild,
          roleId,
          discordUserId: user.discordId,
          trigger,
          result: 'success',
          label,
          action: 'added',
          bundle,
        });
      }
    }

    // Pending Order goes away only when nothing else awaits payment
    await syncPendingRole(user, { excludeOrderId: order._id, trigger, guild, order, bundle });
    // Loyalty tiers recompute from the new paid stats
    await applyTierRoles(user, { trigger, guild, order, bundle });

    await logRoleBundle({
      title: '🎖️ رتب ما بعد الدفع',
      color: COLORS.success,
      order,
      discordUserId: user.discordId,
      trigger,
      entries: bundle,
    });

    return { done: true, granted };
  } catch (err) {
    await Order.updateOne(
      { _id: order._id },
      { $set: { discordPaidRolesGranted: false } }
    ).catch(() => {});
    console.warn(`Paid roles grant failed for ${order.orderNumber}:`, err.message);
    logRoleEvent({
      result: 'failure',
      order,
      roleId: err._roleId,
      discordUserId: user?.discordId,
      trigger,
      detail: 'فشل منح رتب ما بعد الدفع — التفاصيل التقنية في سجل الأخطاء',
    }).catch(() => {});
    logError({ module: 'lib/orderRoles.js', operation: 'apply paid roles', err, ref: order.orderNumber }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}

// ---------- refund ----------

// Removes THIS order's service role (from the order snapshot, falling back to
// the live service for pre-snapshot orders) and conditionally Paid Customer.
// Customer is never removed by a refund. Idempotent via the
// discordRefundRolesRemovedAt claim (released on failure).
export async function removeRefundRoles(order, user, { trigger = 'تلقائي (بعد الاسترجاع)', guild: injectedGuild } = {}) {
  try {
    const ids = lifecycleRoleIds();
    if (!user?.discordId) return { done: false, reason: 'no-discord-id' };
    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };

    const claim = await Order.findOneAndUpdate(
      { _id: order._id, discordRefundRolesRemovedAt: null },
      { $set: { discordRefundRolesRemovedAt: new Date() } }
    );
    if (!claim) return { done: false, reason: 'already-claimed' };

    const member = await fetchMember(guild, user.discordId);
    if (!member) {
      // Nothing to remove from a member who left — keep the claim (idempotent)
      await logRoleChange({
        order,
        guild,
        discordUserId: user.discordId,
        trigger,
        result: 'not_in_guild',
        label: 'إزالة رتب الاسترجاع',
        detail: 'العميل خارج السيرفر — لا رتب لإزالتها',
      });
      return { done: true, notInGuild: true };
    }

    const removed = [];
    const bundle = [];

    // Service roles: grantedRoleIds records exactly what this order handed out
    // (a cart can earn several). Orders granted before that field existed fall
    // back to the snapshot → live-service chain, unchanged.
    let serviceRoleIds = (order.grantedRoleIds || []).map((id) => String(id).trim()).filter(Boolean);
    if (!serviceRoleIds.length) {
      const snapshotRoleId = String(order.serviceSnapshot?.discordRoleId || '').trim();
      if (snapshotRoleId) {
        serviceRoleIds = [snapshotRoleId];
      } else {
        const service = await Service.findById(order.service)
          .select('discordRoleId')
          .catch(() => null);
        const liveRoleId = String(service?.discordRoleId || '').trim();
        if (liveRoleId) serviceRoleIds = [liveRoleId];
      }
    }

    // Another paid, non-refunded order that still earns the SAME role keeps it.
    // The lookup spans both shapes: a legacy order's top-level snapshot, a cart
    // order's per-line snapshots, and whatever was actually granted.
    if (serviceRoleIds.length) {
      const others = await Order.find({
        user: user._id,
        _id: { $ne: order._id },
        paymentStatus: 'paid',
        status: { $ne: 'refunded' },
      })
        .select('serviceSnapshot.discordRoleId items.serviceSnapshot.discordRoleId grantedRoleIds')
        .lean();

      const stillEarnedRoles = new Set();
      for (const other of others) {
        const top = String(other.serviceSnapshot?.discordRoleId || '').trim();
        if (top) stillEarnedRoles.add(top);
        for (const id of other.grantedRoleIds || []) {
          if (String(id).trim()) stillEarnedRoles.add(String(id).trim());
        }
        for (const item of other.items || []) {
          const lineRole = String(item.serviceSnapshot?.discordRoleId || '').trim();
          if (lineRole) stillEarnedRoles.add(lineRole);
        }
      }

      for (const serviceRoleId of serviceRoleIds) {
        if (stillEarnedRoles.has(serviceRoleId)) continue;
        const result = await setRole(member, serviceRoleId, 'remove', `Refund — order ${order.orderNumber}`);
        if (result === 'removed') {
          removed.push(serviceRoleId);
          await logRoleChange({
            order,
            guild,
            roleId: serviceRoleId,
            discordUserId: user.discordId,
            trigger,
            result: 'success',
            label: 'رتبة الخدمة',
            action: 'removed',
            bundle,
          });
        }
      }
    }

    // Paid Customer survives as long as ANY other paid non-refunded order exists
    if (ids.paidCustomer) {
      const orders = await Order.find({ user: user._id })
        .select('status paymentStatus')
        .lean();
      if (!hasOtherPaidOrders(orders, order._id)) {
        const result = await setRole(member, ids.paidCustomer, 'remove', `Refund — order ${order.orderNumber}`);
        if (result === 'removed') {
          removed.push(ids.paidCustomer);
          await logRoleChange({
            order,
            guild,
            roleId: ids.paidCustomer,
            discordUserId: user.discordId,
            trigger,
            result: 'success',
            label: 'Paid Customer',
            action: 'removed',
            detail: 'لا طلبات مدفوعة أخرى لهذا العميل',
            bundle,
          });
        }
      }
    }

    // Tiers recompute from the reduced stats (may downgrade)
    await applyTierRoles(user, { trigger, guild, order, bundle });

    await logRoleBundle({
      title: '↩️ رتب ما بعد الاسترجاع',
      color: COLORS.warn,
      order,
      discordUserId: user.discordId,
      trigger,
      entries: bundle,
    });

    return { done: true, removed };
  } catch (err) {
    await Order.updateOne(
      { _id: order._id },
      { $set: { discordRefundRolesRemovedAt: null } }
    ).catch(() => {});
    console.warn(`Refund role removal failed for ${order.orderNumber}:`, err.message);
    logRoleEvent({
      result: 'failure',
      order,
      roleId: err._roleId,
      discordUserId: user?.discordId,
      trigger,
      detail: 'فشل إزالة رتب الاسترجاع — التفاصيل التقنية في سجل الأخطاء',
    }).catch(() => {});
    logError({ module: 'lib/orderRoles.js', operation: 'remove refund roles', err, ref: order.orderNumber }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}

// ---------- full re-sync (admin action) ----------

// Recomputes every lifecycle role for a user from their orders. Safe to run
// repeatedly: every mutation is has/absent-guarded.
export async function syncUserRoles(user, { trigger = 'يدوي (من لوحة الإدارة)', guild: injectedGuild } = {}) {
  try {
    const ids = lifecycleRoleIds();
    if (!user?.discordId) return { done: false, reason: 'no-discord-id' };
    const guild = await resolveGuild(injectedGuild);
    if (!guild) return { done: false, reason: 'bot-unavailable' };
    const member = await fetchMember(guild, user.discordId);
    if (!member) return { done: false, reason: 'not-in-guild' };

    const orders = await Order.find({ user: user._id })
      .select('status paymentStatus amount paidAt')
      .lean();
    const awaiting = orders.some((o) => AWAITING_STATUSES.includes(o.status));
    const paidActive = orders.some(isPaidActive);
    const everPaid = orders.some((o) => o.paymentStatus === 'paid' || o.paidAt);

    const actions = [
      ['Pending Order', ids.pending, awaiting ? 'add' : 'remove'],
      ['Customer', ids.customer, everPaid ? 'add' : 'remove'],
      ['Paid Customer', ids.paidCustomer, paidActive ? 'add' : 'remove'],
    ];
    const changes = [];
    const bundle = [];
    for (const [label, roleId, action] of actions) {
      if (!roleId) continue;
      const result = await setRole(member, roleId, action, 'Admin role re-sync');
      if (result === 'added' || result === 'removed') {
        changes.push({ label, action: result });
        await logRoleChange({
          guild,
          roleId,
          discordUserId: user.discordId,
          trigger,
          result: 'success',
          label,
          action: result,
          bundle,
        });
      }
    }
    const tier = await applyTierRoles(user, { trigger, guild, bundle });

    // A re-sync that changed nothing stays silent — logRoleBundle drops it
    await logRoleBundle({
      title: '🔄 إعادة مزامنة رتب العميل',
      color: COLORS.info,
      discordUserId: user.discordId,
      trigger,
      entries: bundle,
    });
    return { done: true, changes, tier: tier.target ?? null };
  } catch (err) {
    console.warn('User role sync failed:', err.message);
    logError({ module: 'lib/orderRoles.js', operation: 'sync user roles', err }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}
