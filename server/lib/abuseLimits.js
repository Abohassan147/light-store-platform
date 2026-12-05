// Per-CUSTOMER abuse limits for order creation.
//
// The IP-keyed rate limiters in server.js are the outer wall; this is the
// inner one. It exists because the expensive things an order creates are
// per-account, not per-IP: a private Discord channel staff have to read, an
// open Stripe session, and a coupon RESERVATION (lib/coupons.js counts
// pending orders as used, so unpaid orders can drain a single-use coupon).
//
// resolveAbuseLimits is pure. checkOrderAbuseLimits reads the DB and (for the
// ticket cap) the Discord channel cache; it is called from BOTH the enforcing
// path (POST /api/orders) and the advisory path (POST /api/cart/preview), so
// the storefront can never promise a checkout the server will refuse.

import Order from '../models/Order.js';
import Conversation from '../models/Conversation.js';
import { countOpenPanelTickets } from './ticketPanel.js';
import {
  MAX_OPEN_TICKETS_CEILING,
  MAX_PENDING_ORDERS_CEILING,
  ORDER_COOLDOWN_MAX_SECONDS,
  MAX_ORDERS_PER_DAY_CEILING,
} from './cartLimits.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Orders that still cost us something and are not finished yet.
// 'failed' belongs here as much as 'pending': a payment_failed order is
// retryable from the order page, so without it a customer whose card keeps
// declining could accumulate open orders without limit. 'cancelled' and
// 'abandoned' are deliberately excluded — they walked away, and the ticket
// cap covers any channel that is still open.
const OPEN_ORDER_MATCH = [
  { paymentStatus: 'pending' },
  { paymentStatus: 'failed' },
  { status: 'quote_requested' },
];

const clamp = (value, fallback, ceiling) => {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  if (n < 0) return 0;
  return Math.min(n, ceiling);
};

// Admin-tunable policy → the numbers actually enforced. An admin can LOOSEN
// a limit (or disable one with 0) but can never push it past the code ceiling
// in lib/cartLimits.js, so a fat-fingered settings value can't take the wall
// down. 0 means "no limit on this dimension" and is deliberate, not a bug.
export function resolveAbuseLimits(settings) {
  const a = settings?.abuseLimits || {};
  return {
    maxOpenTickets: clamp(a.maxOpenTickets, 3, MAX_OPEN_TICKETS_CEILING),
    maxPendingOrders: clamp(a.maxPendingOrders, 3, MAX_PENDING_ORDERS_CEILING),
    orderCooldownSeconds: clamp(a.orderCooldownSeconds, 60, ORDER_COOLDOWN_MAX_SECONDS),
    maxOrdersPerDay: clamp(a.maxOrdersPerDay, 10, MAX_ORDERS_PER_DAY_CEILING),
  };
}

// Which of the two "open order" reasons tripped, so the customer is told what
// to actually DO — pay/cancel a checkout is different advice from wait for a
// quote reply.
function openOrdersMessage({ pendingPayment, quoteRequested, limit }) {
  if (pendingPayment >= quoteRequested) {
    return {
      code: 'pending_orders',
      message: `لديك ${pendingPayment} طلبات غير مدفوعة بالفعل — أكمل الدفع أو ألغِ أحدها من صفحة «طلباتي» قبل إنشاء طلب جديد (الحد ${limit})`,
      params: { count: pendingPayment, limit },
    };
  }
  return {
    code: 'open_quotes',
    message: `لديك ${quoteRequested} طلبات تسعير مفتوحة — انتظر رد الفريق عليها قبل إرسال طلب جديد (الحد ${limit})`,
    params: { count: quoteRequested, limit },
  };
}

// Returns { ok: true } or { ok: false, code, message, params, status }.
// `status` is 429 for the rate-shaped limits and 400 for the state-shaped
// ones (the customer has to go do something first).
//
// NOTE for callers: return these with
// res.status(...).json({ message, code, params }).
// Do NOT throw them — the central error handler in server.js rewrites every
// 4xx it catches into the generic 'بيانات غير صالحة', which would erase the
// one thing that makes these limits usable: the explanation.
export async function checkOrderAbuseLimits({ userId, discordId = '', limits, now = new Date() }) {
  const dayAgo = new Date(new Date(now).getTime() - DAY_MS);

  const [openOrders, recentOrders, openTickets] = await Promise.all([
    limits.maxPendingOrders > 0
      ? Order.find({ user: userId, $or: OPEN_ORDER_MATCH })
          .select('status paymentStatus')
          .limit(limits.maxPendingOrders + 1)
          .lean()
      : Promise.resolve([]),
    limits.maxOrdersPerDay > 0
      ? Order.countDocuments({ user: userId, createdAt: { $gte: dayAgo } })
      : Promise.resolve(0),
    limits.maxOpenTickets > 0 ? countOpenTickets(userId, discordId) : Promise.resolve(0),
  ]);

  if (limits.maxPendingOrders > 0 && openOrders.length >= limits.maxPendingOrders) {
    return {
      ok: false,
      status: 400,
      ...openOrdersMessage({
        pendingPayment: openOrders.filter((o) => ['pending', 'failed'].includes(o.paymentStatus))
          .length,
        quoteRequested: openOrders.filter((o) => o.status === 'quote_requested').length,
        limit: limits.maxPendingOrders,
      }),
    };
  }

  if (limits.maxOpenTickets > 0 && openTickets >= limits.maxOpenTickets) {
    return {
      ok: false,
      status: 400,
      code: 'open_tickets',
      message: `لديك ${openTickets} تذاكر أو محادثات مفتوحة — أغلق إحداها قبل إنشاء طلب جديد (الحد ${limits.maxOpenTickets})`,
      params: { count: openTickets, limit: limits.maxOpenTickets },
    };
  }

  if (limits.maxOrdersPerDay > 0 && recentOrders >= limits.maxOrdersPerDay) {
    return {
      ok: false,
      status: 429,
      code: 'daily_orders',
      message: `تجاوزت الحد اليومي لعدد الطلبات (${limits.maxOrdersPerDay} طلب خلال 24 ساعة) — تواصل معنا عبر تذكرة إذا كنت تحتاج المزيد`,
      params: { limit: limits.maxOrdersPerDay },
    };
  }

  return { ok: true };
}

// Open ticket SLOTS come from three places, because that is where the state
// lives: order tickets are tracked in MongoDB, panel tickets in the channel
// topic, and in-site chat conversations in their own collection — a customer
// without Discord must not get an unlimited free channel.
// The order-side status filter is the self-heal — a finished order whose
// channel was deleted by hand must not hold a slot forever.
// Exported for routes/chat.js, which applies the same budget when a customer
// opens a support conversation.
export async function countOpenTicketSlots(userId, discordId) {
  const [fromOrders, fromPanel, fromConversations] = await Promise.all([
    Order.countDocuments({
      user: userId,
      discordTicketChannelId: { $ne: '' },
      ticketClosedAt: null,
      status: { $nin: ['completed', 'cancelled', 'refunded', 'abandoned'] },
    }),
    countOpenPanelTickets(discordId),
    Conversation.countDocuments({ user: userId, status: 'open' }),
  ]);
  return fromOrders + fromPanel + fromConversations;
}

const countOpenTickets = countOpenTicketSlots;
