// Inactivity follow-up + auto-close for order tickets that are WAITING ON THE
// CUSTOMER (quote_requested / pending_payment). Timeline, measured from the
// last STAFF message:
//   12h → gentle reminder     48h → "still saved" reminder     72h → close
//
// The counter only runs while the ticket is genuinely waiting on the
// customer: last staff message NEWER than the last customer message. A ticket
// where the customer wrote last — or where staff never replied at all (the
// bot's initial embed does not count) — is OUR delay and is never nagged or
// closed, no matter how long it sits.
//
// Every transition is an atomic claim that re-checks status, so a payment
// landing between query and claim (webhook race) makes the claim miss — a
// paid order is never reminded or closed here. Same discipline as
// lib/orderExpiry.js, which this module is modeled on.
//
// Closing saves the transcript first (closeOrderTicketChannel in
// lib/ticketPanel.js — shared with the close button), then, ONLY for
// quote_requested orders, flips the status to 'abandoned' (reopenable from
// the order page). pending_payment orders just lose the idle channel; their
// status stays with the 24h payment sweeper.

import Order from '../models/Order.js';
import User from '../models/User.js';
import { botReady, getGuild } from './discordBot.js';
import { closeOrderTicketChannel } from './ticketPanel.js';
import { invalidateTicketActivityCache } from './ticketActivity.js';
import { dt, resolveLocale } from './discordI18n.js';
import { logError, logOrderTicketLifecycle } from './discordLog.js';

export const REMINDER_1_MS = 12 * 60 * 60 * 1000;
export const REMINDER_2_MS = 48 * 60 * 60 * 1000;
export const AUTO_CLOSE_MS = 72 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_SWEEP_DELAY_MS = 60 * 1000; // let the Discord bot connect first

const SWEEPABLE_STATUSES = ['quote_requested', 'pending_payment'];

const clientHome = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');

const orderPageUrl = (order) => `${clientHome()}/account/orders/${order._id}`;

// Is this ticket waiting on the customer? (exported for tests)
export function waitingForCustomer(order) {
  const staffAt = order.ticketLastStaffMessageAt
    ? new Date(order.ticketLastStaffMessageAt).getTime()
    : 0;
  if (!staffAt) return false; // staff never replied — our delay
  const customerAt = order.ticketLastCustomerMessageAt
    ? new Date(order.ticketLastCustomerMessageAt).getTime()
    : 0;
  return staffAt > customerAt;
}

// Pure decision: what (if anything) should the sweeper do with this order
// right now? Returns null or { action: 'reminder1'|'reminder2'|'close',
// nextStage } — the caller still takes an atomic claim before acting.
export function ticketInactivityStage(order, now = new Date()) {
  if (!SWEEPABLE_STATUSES.includes(order.status)) return null;
  if (order.ticketClosedAt) return null;
  if (!waitingForCustomer(order)) return null;

  const elapsed = now - new Date(order.ticketLastStaffMessageAt).getTime();
  const stage = Number(order.ticketReminderStage) || 0;
  if (elapsed >= AUTO_CLOSE_MS) return { action: 'close' };
  if (elapsed >= REMINDER_2_MS && stage < 2) return { action: 'reminder2', nextStage: 2 };
  if (elapsed >= REMINDER_1_MS && stage < 1) return { action: 'reminder1', nextStage: 1 };
  return null;
}

async function sendReminder(guild, order, customer, decision) {
  // Atomic stage claim: re-checks status + stage, so a webhook that just
  // marked the order paid — or a concurrent sweep — makes this miss.
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      ticketReminderStage: Number(order.ticketReminderStage) || 0,
      status: { $in: SWEEPABLE_STATUSES },
      ticketClosedAt: null,
    },
    { $set: { ticketReminderStage: decision.nextStage } }
  );
  if (!claimed) return false;

  try {
    const channel = await guild.channels.fetch(order.discordTicketChannelId);
    if (!channel?.isTextBased()) throw new Error('ticket channel is not text-based');
    const locale = resolveLocale(customer?.locale);
    await channel.send({
      content: dt(locale, `inactivity.${decision.action}`, {
        memberId: customer?.discordId || '',
        orderNumber: order.orderNumber,
      }),
      allowedMentions: customer?.discordId ? { users: [customer.discordId] } : { parse: [] },
    });
    return true;
  } catch (err) {
    // Release the stage so the next sweep retries the send
    await Order.updateOne(
      { _id: order._id, ticketReminderStage: decision.nextStage },
      { $set: { ticketReminderStage: Number(order.ticketReminderStage) || 0 } }
    ).catch(() => {});
    console.warn(`[ticket-inactivity] reminder failed for ${order.orderNumber}:`, err.message);
    logError({
      module: 'lib/ticketInactivity.js',
      operation: `send ${decision.action}`,
      err,
      ref: order.orderNumber,
    }).catch(() => {});
    return false;
  }
}

async function autoCloseTicket(guild, order, customer) {
  // Atomic close claim: whoever stamps ticketAutoClosedAt first does the
  // close. Re-checks status, so a payment racing the sweeper wins.
  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: { $in: SWEEPABLE_STATUSES },
      ticketClosedAt: null,
      ticketAutoClosedAt: null,
    },
    { $set: { ticketAutoClosedAt: new Date() } },
    { new: true }
  );
  if (!claimed) return false;

  const release = () =>
    Order.updateOne({ _id: order._id }, { $set: { ticketAutoClosedAt: null } }).catch(() => {});

  const locale = resolveLocale(customer?.locale);
  const url = orderPageUrl(order);

  let channel = null;
  try {
    channel = await guild.channels.fetch(order.discordTicketChannelId);
  } catch {
    channel = null;
  }

  if (!channel) {
    // Channel already deleted by hand — just record the closure (self-heal)
    await Order.updateOne(
      { _id: order._id },
      { $set: { ticketClosedAt: new Date(), ticketClosedBy: 'auto' } }
    ).catch(() => {});
  } else {
    // Farewell message first, so it lands in the transcript too
    try {
      await channel.send({
        content: dt(locale, 'inactivity.closed', { orderNumber: order.orderNumber, url }),
        allowedMentions: { parse: [] },
      });
    } catch {
      // Best effort — the DM below and the order page still tell the story
    }

    const result = await closeOrderTicketChannel(claimed, channel, {
      closedById: 'auto',
      closedByTag: 'LIGHT STORE (auto)',
      ownerId: customer?.discordId || '',
      autoClosed: true,
    });
    if (!result.ok) {
      // Transcript failed or channel busy — release the claim and retry on a
      // later sweep; the ticket stays open and untouched.
      await release();
      return false;
    }
    invalidateTicketActivityCache(order.discordTicketChannelId);
  }

  // Only a quote that never reached payment becomes 'abandoned' (reopenable).
  // The atomic filter keeps a just-paid or admin-moved order untouched.
  const flipped = await Order.findOneAndUpdate(
    { _id: order._id, status: 'quote_requested' },
    { $set: { status: 'abandoned' } }
  );
  if (flipped) {
    logOrderTicketLifecycle(
      claimed,
      '💤 أُغلق طلب التسعير تلقائياً لعدم رد العميل — الحالة الآن «مُغلق مؤقتًا» ويمكن للعميل إعادة فتحه من الموقع'
    ).catch(() => {});
  }

  // Best-effort DM with the way back — plain link, no components
  if (customer?.discordId) {
    try {
      const { client } = await import('./discordBot.js');
      const user = await client.users.fetch(customer.discordId);
      await user.send(dt(locale, 'inactivity.closedDm', { orderNumber: order.orderNumber, url }));
    } catch {
      // Closed DMs / left Discord — silent by design
    }
  }
  return true;
}

export async function sweepInactiveTickets(now = new Date()) {
  if (!botReady()) return 0;
  const guild = await getGuild();
  if (!guild) return 0;

  // needsAdminReview orders are deliberately left alone: something about them
  // already demands a human decision.
  const candidates = await Order.find({
    discordTicketChannelId: { $gt: '' },
    ticketClosedAt: null,
    status: { $in: SWEEPABLE_STATUSES },
    needsAdminReview: { $ne: true },
    ticketLastStaffMessageAt: { $ne: null },
  }).select(
    'user orderNumber status serviceSnapshot discordTicketChannelId ticketCreatedAt ticketClosedAt ticketAutoClosedAt ticketReminderStage ticketLastStaffMessageAt ticketLastCustomerMessageAt'
  );

  let acted = 0;
  for (const order of candidates) {
    const decision = ticketInactivityStage(order, now);
    if (!decision) continue;
    try {
      const customer = await User.findById(order.user).select('discordId locale');
      const did =
        decision.action === 'close'
          ? await autoCloseTicket(guild, order, customer)
          : await sendReminder(guild, order, customer, decision);
      if (did) acted += 1;
    } catch (err) {
      logError({
        module: 'lib/ticketInactivity.js',
        operation: `sweep ${decision.action}`,
        err,
        ref: order.orderNumber,
      }).catch(() => {});
    }
  }
  if (acted) console.log(`[ticket-inactivity] acted on ${acted} idle ticket(s)`);
  return acted;
}

export function startTicketInactivitySweeper() {
  const sweep = () =>
    sweepInactiveTickets().catch((err) =>
      console.warn('[ticket-inactivity] sweep failed:', err.message)
    );
  setTimeout(sweep, FIRST_SWEEP_DELAY_MS).unref?.();
  const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref?.();
  return timer;
}
