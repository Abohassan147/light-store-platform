import { EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import User from '../models/User.js';
import { botReady, getGuild } from './discordBot.js';
import { toMinorUnits } from './pricing.js';

// Routed Discord logging — one dedicated channel per event family, resolved
// ONLY from environment variables. There are no hardcoded channel ids and no
// cross-channel fallbacks: a missing id means a safe console warning naming
// the missing variable, never a message in the wrong room. The single allowed
// pairing is event-channel + errors-channel for the technical detail of a
// failed important operation (e.g. role grant → roles-log, its Missing
// Permissions error → errors-log).
//
// Every export is fail-safe by construction: it never throws, never rejects,
// and a Discord failure can never break an order, a payment or a webhook.

export const LOG_CHANNEL_ENV = {
  orders: 'DISCORD_ORDERS_LOG_CHANNEL_ID',
  payments: 'DISCORD_PAYMENT_LOG_CHANNEL_ID',
  tickets: 'DISCORD_TICKETS_LOG_CHANNEL_ID',
  roles: 'DISCORD_ROLES_LOG_CHANNEL_ID',
  admin: 'DISCORD_ADMIN_ACTIONS_LOG_CHANNEL_ID',
  auth: 'DISCORD_AUTH_LOG_CHANNEL_ID',
  security: 'DISCORD_SECURITY_LOG_CHANNEL_ID',
  media: 'DISCORD_MEDIA_LOG_CHANNEL_ID',
  errors: 'DISCORD_ERRORS_LOG_CHANNEL_ID',
  system: 'DISCORD_SYSTEM_LOG_CHANNEL_ID',
};

export const LOG_KINDS = Object.keys(LOG_CHANNEL_ENV);

export function resolveLogChannelId(kind, env = process.env) {
  const envName = LOG_CHANNEL_ENV[kind];
  if (!envName) return '';
  return String(env[envName] || '').trim();
}

// ---------- shared labels / formatting (exported for reuse + tests) ----------

export const STATUS_AR = {
  quote_requested: 'بانتظار التسعير',
  pending_payment: 'بانتظار الدفع',
  paid: 'مدفوع',
  in_progress: 'قيد التنفيذ',
  delivered: 'تم التسليم',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  refunded: 'مسترجع',
  payment_failed: 'فشل الدفع',
};

export const PAY_AR = {
  not_required: 'غير مطلوب',
  pending: 'بانتظار الدفع',
  paid: 'مدفوع ✅',
  failed: 'فشل الدفع',
  cancelled: 'ملغي',
  refunded: 'مسترجع',
};

export const PRICE_TYPE_AR = {
  fixed: 'سعر ثابت',
  starts_from: 'يبدأ من',
  quote: 'حسب الطلب',
};

// Ticket type keys shown in tickets-log (spec: manual-order / support /
// inquiry / payment-problem / website-order)
export const TICKET_TYPE_KEYS = {
  order: 'manual-order',
  support: 'support',
  inquiry: 'inquiry',
  payment: 'payment-problem',
  website: 'website-order',
};

// Log colors: green success, yellow warning/change, red error/denial,
// blue info, purple admin action
export const COLORS = {
  success: 0x22c55e,
  warn: 0xf59e0b,
  error: 0xef4444,
  info: 0x38bdf8,
  admin: 0x8b5cf6,
  gold: 0xd4af37,
};

const GOLD = COLORS.gold;
const GREEN = COLORS.success;
const RED = COLORS.error;
const BLUE = COLORS.info;

export const cut = (text, max) => {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const money = (amount, currency) =>
  `${Number(amount || 0)} ${String(currency || 'usd').toUpperCase()}`;

// Stripe ids are shown shortened — enough to find them in the dashboard,
// never a full copy-pasteable value
export const shortId = (id) => {
  const s = String(id || '');
  if (!s) return '—';
  return s.length <= 18 ? s : `${s.slice(0, 10)}…${s.slice(-6)}`;
};

const clientHome = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');

const adminOrderUrl = (order) => `${clientHome()}/admin/orders/${order._id}`;

const ticketField = (order) =>
  order.discordTicketChannelId ? `<#${order.discordTicketChannelId}>` : 'غير متاحة';

// Unified base for the routed log embeds: color + title + timestamp + footer
export const baseLogEmbed = (color, title) =>
  new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setTimestamp(new Date())
    .setFooter({ text: 'LIGHT STORE' });

// ---------- redaction / diff / error sanitizing (pure, unit-tested) ----------

// Field names that must never be logged with their values, even in diffs
const SECRET_FIELD_RX = /password|secret|token|jwt|cookie|authorization|webhook|credential/i;

// Secret-looking values inside free text (error messages, values)
const SECRET_VALUE_RX = /(sk_live_|sk_test_|rk_live_|rk_test_|whsec_|Bearer\s+|Bot\s+)[\w.\-]+/g;

const VALUE_MAX = 120;

export function formatLogValue(value) {
  if (value === undefined || value === null || value === '') return 'غير محدد';
  if (value instanceof Date) return isNaN(value.getTime()) ? 'غير محدد' : value.toISOString();
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    let json;
    try {
      json = JSON.stringify(value);
    } catch {
      json = String(value);
    }
    return cut(json, VALUE_MAX);
  }
  return cut(String(value).replace(SECRET_VALUE_RX, '$1[REDACTED]'), VALUE_MAX);
}

// Compares two plain objects and returns ONLY the fields that actually
// changed, as { field, before, after } with safe formatting. Secret-named
// fields keep their change visible but never their values. Never returns
// the whole document.
export function safeDiff(before = {}, after = {}, { fields, maxFields = 20 } = {}) {
  const skip = new Set(['_id', '__v', 'createdAt', 'updatedAt']);
  const keys =
    fields ||
    [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter(
      (k) => !skip.has(k)
    );

  const changes = [];
  for (const field of keys) {
    const rawBefore = before?.[field];
    const rawAfter = after?.[field];
    let same;
    try {
      same = JSON.stringify(rawBefore ?? null) === JSON.stringify(rawAfter ?? null);
    } catch {
      same = rawBefore === rawAfter;
    }
    if (same) continue;
    if (SECRET_FIELD_RX.test(field)) {
      changes.push({ field, before: '[REDACTED]', after: '[REDACTED]' });
    } else {
      changes.push({ field, before: formatLogValue(rawBefore), after: formatLogValue(rawAfter) });
    }
    if (changes.length >= maxFields) break;
  }
  return changes;
}

// Error → safe short shape: no absolute paths, no secrets, no full stack
export function sanitizeError(err) {
  const message = String(err?.message || err || 'unknown error')
    .replace(/[A-Za-z]:\\[^\s'")]+/g, '[path]')
    // Leftover Windows path fragments (paths with spaces split on the first pass)
    .replace(/\S+\\\S+/g, '[path]')
    .replace(/\/(?:home|usr|var|opt|srv|root)\/[^\s'")]+/g, '[path]')
    .replace(SECRET_VALUE_RX, '$1[REDACTED]')
    .slice(0, 300);
  return {
    name: String(err?.name || 'Error').slice(0, 60),
    code: err?.code != null ? String(err.code).slice(0, 40) : '',
    message,
  };
}

// ---------- transport ----------

// Resolved channels are cached: the permission probe used to run on EVERY
// single log message (channel lookup + permission recomputation). The cache is
// dropped as soon as a send actually fails, so a deleted/moved/re-permissioned
// channel is re-resolved on the next attempt instead of failing forever.
const CHANNEL_CACHE_MS = 5 * 60 * 1000;
const channelCache = new Map(); // kind → { at, channelId, channel }

export function _invalidateLogChannel(kind) {
  if (kind === undefined) channelCache.clear();
  else channelCache.delete(kind);
}

// Returns { ok, reason, channel } — reason is a short machine-readable tag
// used by the startup probe. Never throws. `force` skips the cache (the
// startup probe always wants the live answer).
async function inspectChannel(kind, { force = false } = {}) {
  const channelId = resolveLogChannelId(kind);
  if (!channelId) return { ok: false, reason: 'missing id' };

  if (!force) {
    const cached = channelCache.get(kind);
    if (cached && cached.channelId === channelId && Date.now() - cached.at < CHANNEL_CACHE_MS) {
      return { ok: true, reason: 'ready', channel: cached.channel };
    }
  }

  const guild = await getGuild();
  if (!guild) return { ok: false, reason: 'bot/guild unavailable' };

  let channel = guild.channels.cache.get(channelId) || null;
  if (!channel) {
    try {
      channel = await guild.channels.fetch(channelId);
    } catch {
      return { ok: false, reason: 'not found in guild' };
    }
  }
  if (!channel?.isTextBased()) return { ok: false, reason: 'not a text channel' };
  const perms = channel.permissionsFor(guild.members.me);
  const needed = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
  ];
  if (!perms?.has(needed)) return { ok: false, reason: 'missing permissions' };
  channelCache.set(kind, { at: Date.now(), channelId, channel });
  return { ok: true, reason: 'ready', channel };
}

// ---------- volume control: dedupe + per-channel budget ----------

// A log channel is read by humans: the same line sixty times in a row is
// noise, and a burst (rate-limit flood, crash loop, a broken channel mirroring
// its whole traffic into the errors log) buries everything that matters.
// Two clock-driven guards — no timers, no background work:
//   dedupe — an IDENTICAL message (same kind + same rendered text) is delivered
//            once per window; repeats are counted and dropped.
//   budget — at most `budgetMax` deliveries per kind per window; the rest are
//            dropped and counted.
// Neither guard is ever silent: what was suppressed is reported as a quiet
// subtext line on the next delivered message of that kind.
//
// Business channels keep a generous budget — dropping a real customer event is
// worse than a little noise. The machine-driven channels (security / errors /
// auth / system) are the flood-prone ones and are capped harder.
export const VOLUME_RULES = {
  default: { dedupeMs: 60_000, budgetMax: 30, budgetMs: 60_000 },
  security: { dedupeMs: 300_000, budgetMax: 8, budgetMs: 300_000 },
  errors: { dedupeMs: 300_000, budgetMax: 10, budgetMs: 300_000 },
  auth: { dedupeMs: 300_000, budgetMax: 20, budgetMs: 300_000 },
  system: { dedupeMs: 300_000, budgetMax: 10, budgetMs: 300_000 },
};

export const volumeRule = (kind) => VOLUME_RULES[kind] || VOLUME_RULES.default;

// The rendered TEXT of a payload. Color, footer and timestamp are deliberately
// excluded, so the same event a minute later shares one fingerprint.
export function logFingerprint(payload = {}) {
  const parts = [String(payload.content || '')];
  for (const embed of payload.embeds || []) {
    const d = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed?.data || embed || {};
    parts.push(String(d.title || ''), String(d.description || ''));
    for (const f of d.fields || []) parts.push(String(f.name || ''), String(f.value || ''));
  }
  return parts.join(' ');
}

const dedupeState = new Map(); // `${kind} ${fingerprint}` → { at, suppressed }
const budgetState = new Map(); // kind → { windowStart, sent, dropped }

// Hard ceiling so a stream of never-repeating messages can't grow the map
const DEDUPE_MAX_ENTRIES = 500;

export function _resetLogVolume() {
  dedupeState.clear();
  budgetState.clear();
}

const minutesOf = (ms) => Math.max(1, Math.round(ms / 60_000));
const repeatNote = (n, ms) =>
  `🔁 كُتمت ${n} رسالة مطابقة لهذه خلال آخر ${minutesOf(ms)} دقيقة`;
const dropNote = (n, ms) =>
  `⏳ كُتمت ${n} رسالة في هذه القناة — تجاوز الحد خلال ${minutesOf(ms)} دقيقة`;

// Reports (and forgets) the suppressed counts of EXPIRED entries of this kind,
// so a burst that already stopped is still accounted for on the next message.
function drainExpiredNotes(kind, now, rule) {
  const prefix = `${kind} `;
  const notes = [];
  for (const [key, entry] of dedupeState) {
    if (!key.startsWith(prefix) || now - entry.at < rule.dedupeMs) continue;
    if (entry.suppressed > 0) notes.push(repeatNote(entry.suppressed, rule.dedupeMs));
    dedupeState.delete(key);
  }
  if (dedupeState.size > DEDUPE_MAX_ENTRIES) dedupeState.clear();
  return notes.slice(0, 3);
}

// Decides whether this exact message may be delivered right now.
// { allow, notes } — notes describe what was suppressed since the last
// delivery. Never throws: a bug in the accounting must not drop a real log.
export function admitLog(kind, fingerprint, now = Date.now()) {
  try {
    const rule = volumeRule(kind);
    const key = `${kind} ${fingerprint}`;

    const seen = dedupeState.get(key);
    if (seen && now - seen.at < rule.dedupeMs) {
      seen.suppressed += 1;
      return { allow: false, notes: [] };
    }
    dedupeState.delete(key);

    const notes = [];
    if (seen?.suppressed > 0) notes.push(repeatNote(seen.suppressed, rule.dedupeMs));
    notes.push(...drainExpiredNotes(kind, now, rule));

    const current = budgetState.get(kind);
    if (!current || now - current.windowStart >= rule.budgetMs) {
      if (current?.dropped > 0) notes.push(dropNote(current.dropped, rule.budgetMs));
      budgetState.set(kind, { windowStart: now, sent: 0, dropped: 0 });
    }
    const budget = budgetState.get(kind);
    if (budget.sent >= rule.budgetMax) {
      budget.dropped += 1;
      return { allow: false, notes: [] };
    }

    budget.sent += 1;
    dedupeState.set(key, { at: now, suppressed: 0 });
    return { allow: true, notes };
  } catch {
    return { allow: true, notes: [] };
  }
}

// Suppression notes ride along as Discord subtext above the real message —
// never as an extra message, and never at the cost of the message itself.
export function withVolumeNotes(payload, notes = []) {
  if (!notes.length) return payload;
  const prefix = notes.map((n) => `-# ${n}`).join('\n');
  const content = String(payload.content || '');
  const merged = content ? `${prefix}\n${content}` : prefix;
  if (merged.length > 2000) return payload;
  return { ...payload, content: merged };
}

// Two log kinds pointing at the SAME channel is the classic cause of "every
// event shows up twice in this room": several events are logged to two
// families on purpose (an order status change is both an order event and an
// admin action). Surfaced in the startup report so it can't go unnoticed.
export function findDuplicateLogChannels(env = process.env) {
  const byChannel = new Map();
  for (const kind of LOG_KINDS) {
    const id = resolveLogChannelId(kind, env);
    if (!id) continue;
    if (!byChannel.has(id)) byChannel.set(id, []);
    byChannel.get(id).push(kind);
  }
  return [...byChannel.entries()]
    .filter(([, kinds]) => kinds.length > 1)
    .map(([channelId, kinds]) => ({ channelId, kinds }));
}

// Applied to every outgoing log message: mentions render but never ping,
// and embeds get the unified footer/timestamp when the builder left them out.
export function finalizeLogPayload(payload) {
  const final = { ...payload, allowedMentions: { parse: [] } };
  for (const embed of final.embeds || []) {
    if (typeof embed?.setFooter === 'function') {
      if (!embed.data?.footer) embed.setFooter({ text: 'LIGHT STORE' });
      if (!embed.data?.timestamp) embed.setTimestamp(new Date());
    }
  }
  return final;
}

// Sends to the ONE channel of the given kind. A missing/broken channel warns
// on the console (naming the env var — never the token) and returns false;
// the event is dropped, never rerouted. Never throws.
export async function sendLog(kind, payload) {
  try {
    if (!LOG_CHANNEL_ENV[kind]) {
      console.warn(`[discord-log] unknown log kind "${kind}" — event dropped`);
      return false;
    }
    if (!botReady()) return false;
    if (!resolveLogChannelId(kind)) {
      console.warn(
        `[discord-log] ${kind}: skipped — set ${LOG_CHANNEL_ENV[kind]} in .env (no fallback channel is used)`
      );
      return false;
    }
    const probe = await inspectChannel(kind);
    if (!probe.ok) {
      console.warn(`[discord-log] ${kind}: skipped — channel ${probe.reason}`);
      return false;
    }
    // Volume gate runs AFTER the channel is known good, so a broken channel
    // never eats the budget and never swallows a suppression note
    const gate = admitLog(kind, logFingerprint(payload));
    if (!gate.allow) return false;
    await probe.channel.send(finalizeLogPayload(withVolumeNotes(payload, gate.notes)));
    return true;
  } catch (err) {
    console.warn(`[discord-log] ${kind} send failed:`, err.message);
    // A send failure can mean the channel was deleted, moved or lost the bot's
    // permissions — drop the cached handle so the next attempt re-resolves it
    _invalidateLogChannel(kind);
    // Failure to deliver a log is itself a technical error — report it to the
    // errors channel, except when the errors channel is the one failing
    // (recursion guard: logError → sendLog('errors') stops here).
    if (kind !== 'errors') {
      logError({
        module: 'lib/discordLog.js',
        operation: `send ${kind} log`,
        err,
      }).catch(() => {});
    }
    return false;
  }
}

// Startup probe (called after the bot is ready): checks ALL routed channels
// and prints one safe line per channel. Returns the per-channel results so
// the system-log startup report can include them.
export async function checkLogChannels() {
  const results = [];
  for (const kind of LOG_KINDS) {
    let probe;
    try {
      probe = await inspectChannel(kind, { force: true });
    } catch {
      probe = { ok: false, reason: 'probe failed' };
    }
    results.push({ kind, ok: probe.ok, reason: probe.reason });
    const hint = probe.ok ? 'ready' : `${probe.reason} (${LOG_CHANNEL_ENV[kind]})`;
    console.log(`Discord ${kind} log channel: ${hint}`);
  }
  return results;
}

// ---------- pure embed builders (unit-tested, no client needed) ----------
// NEVER include: IP addresses, user agents, Stripe secrets, full session ids.

export function buildOrderCreatedEmbed(order, { serviceTitle, customerName, payable, notInGuild } = {}) {
  const priceType = order.serviceSnapshot?.priceType || 'quote';
  const embed = baseLogEmbed(
    payable ? GOLD : BLUE,
    payable
      ? `🛒 طلب جديد — دفع مباشر: ${order.orderNumber}`
      : `💬 طلب تسعير جديد: ${order.orderNumber}`
  )
    .addFields(
      { name: 'رقم الطلب', value: order.orderNumber, inline: true },
      { name: 'الخدمة', value: cut(serviceTitle, 200) || '—', inline: true },
      { name: 'العميل', value: cut(customerName, 100) || 'غير متاح', inline: true },
      { name: 'نوع السعر', value: PRICE_TYPE_AR[priceType] || priceType, inline: true },
      {
        name: 'السعر',
        value: order.amount > 0 ? money(order.amount, order.currency) : 'بانتظار تحديد السعر',
        inline: true,
      },
      { name: 'الحالة', value: STATUS_AR[order.status] || order.status, inline: true },
      { name: 'التذكرة', value: ticketField(order), inline: true },
      { name: 'لوحة الإدارة', value: adminOrderUrl(order) }
    )
    .setTimestamp(order.createdAt || new Date());
  if (notInGuild) {
    embed.addFields({
      name: '⚠️ تنبيه',
      value: 'العميل ليس عضواً في السيرفر — لم تُفتح تذكرة تلقائية لهذا الطلب',
    });
  }
  return embed;
}

export function buildPriceApprovedEmbed(order, { serviceTitle, customerName, adminName, previousAmount } = {}) {
  const p = order.pricing || {};
  const embed = baseLogEmbed(GOLD, `💰 تم اعتماد سعر الطلب: ${order.orderNumber}`)
    .addFields(
      { name: 'رقم الطلب', value: order.orderNumber, inline: true },
      { name: 'الخدمة', value: cut(serviceTitle, 200) || '—', inline: true },
      { name: 'العميل', value: cut(customerName, 100) || 'غير متاح', inline: true },
      {
        name: 'السعر السابق',
        value: previousAmount > 0 ? money(previousAmount, order.currency) : 'لم يكن محدداً',
        inline: true,
      },
      { name: 'السعر الأساسي', value: money(p.basePrice, order.currency), inline: true },
      {
        name: 'الخصم اليدوي',
        value: p.manualDiscountAmount > 0 ? `-${money(p.manualDiscountAmount, order.currency)}` : '—',
        inline: true,
      },
      { name: 'السعر النهائي', value: money(p.finalPrice, order.currency), inline: true },
      { name: 'اعتمده', value: cut(adminName, 100) || 'admin', inline: true },
      { name: 'الحالة', value: STATUS_AR[order.status] || order.status, inline: true },
      { name: 'لوحة الإدارة', value: adminOrderUrl(order) }
    );
  if (order.priceNote) {
    embed.addFields({ name: 'ملاحظة الإدارة', value: cut(order.priceNote, 500) });
  }
  return embed;
}

export function buildPaymentSuccessEmbed(order, { serviceTitle, customerName } = {}) {
  const p = order.pricing || {};
  const embed = baseLogEmbed(GREEN, `✅ تم الدفع بنجاح: ${order.orderNumber}`)
    .addFields(
      { name: 'رقم الطلب', value: order.orderNumber, inline: true },
      { name: 'الخدمة', value: cut(serviceTitle, 200) || '—', inline: true },
      { name: 'العميل', value: cut(customerName, 100) || 'غير متاح', inline: true },
      { name: 'المبلغ', value: money(order.amount, order.currency), inline: true }
    )
    .setTimestamp(order.paidAt || new Date());
  if (order.coupon?.code) {
    embed.addFields({
      name: 'الكوبون',
      value: `${order.coupon.code} (-${money(order.coupon.discountAmount, order.currency)})`,
      inline: true,
    });
  }
  if (p.serviceDiscountAmount > 0) {
    embed.addFields({
      name: 'خصم الخدمة',
      value: `-${money(p.serviceDiscountAmount, order.currency)}`,
      inline: true,
    });
  }
  if (p.manualDiscountAmount > 0) {
    embed.addFields({
      name: 'الخصم اليدوي',
      value: `-${money(p.manualDiscountAmount, order.currency)}`,
      inline: true,
    });
  }
  embed.addFields(
    { name: 'Stripe Session', value: shortId(order.stripeSessionId), inline: true },
    { name: 'لوحة الإدارة', value: adminOrderUrl(order) }
  );
  return embed;
}

// Red alert for a verified-signature payment that did NOT match the order
// (amount/currency/pricingVersion) — the order was intentionally NOT marked
// paid and needs manual review.
export function buildPaymentMismatchEmbed(order, session, reason) {
  const expectedMinor = toMinorUnits(order.amount, order.currency);
  return baseLogEmbed(RED, `🚨 مشكلة في دفع الطلب: ${order.orderNumber}`)
    .setDescription('وصل دفع موقّع من Stripe لا يطابق بيانات الطلب — لم يُعتمد الدفع ويحتاج مراجعة إدارية.')
    .addFields(
      { name: 'رقم الطلب', value: order.orderNumber, inline: true },
      { name: 'نوع المشكلة', value: cut(reason, 200) || 'عدم تطابق', inline: true },
      { name: 'حالة الطلب', value: STATUS_AR[order.status] || order.status, inline: true },
      {
        name: 'المبلغ المتوقع (أصغر وحدة)',
        value: String(expectedMinor),
        inline: true,
      },
      {
        name: 'المبلغ الوارد من Stripe',
        value: session?.amount_total != null ? String(session.amount_total) : 'غير متاح',
        inline: true,
      },
      {
        name: 'العملة (متوقعة / واردة)',
        value: `${String(order.currency || '—').toUpperCase()} / ${String(session?.currency || '—').toUpperCase()}`,
        inline: true,
      },
      {
        name: 'pricingVersion (متوقعة / واردة)',
        value: `${order.pricingVersion ?? 1} / ${session?.metadata?.pricingVersion ?? 'بدون'}`,
        inline: true,
      },
      { name: 'Stripe Session', value: shortId(session?.id), inline: true },
      { name: 'لوحة الإدارة', value: adminOrderUrl(order) }
    );
}

// Admin action embed — purple, Before/After per changed field only
export function buildAdminActionEmbed({
  actorName,
  actorId,
  action,
  entityType,
  entityLabel,
  entityId,
  changes = [],
  result = 'نجاح',
  note,
} = {}) {
  const failed = /فشل|fail/i.test(String(result));
  const embed = baseLogEmbed(failed ? RED : COLORS.admin, `🛠️ إجراء إداري — ${cut(action, 150)}`)
    .addFields(
      { name: 'العملية', value: cut(action, 200) || '—', inline: true },
      { name: 'النوع', value: cut(entityType, 100) || '—', inline: true },
      { name: 'النتيجة', value: cut(result, 100) || 'نجاح', inline: true },
      {
        name: 'الأدمن',
        value: `${cut(actorName, 100) || 'admin'}${actorId ? ` (${actorId})` : ''}`,
        inline: true,
      },
      { name: 'العنصر', value: cut(entityLabel, 200) || '—', inline: true },
      { name: 'المعرف', value: entityId ? String(entityId) : '—', inline: true }
    );
  if (changes.length) {
    const lines = changes.map((c) => `**${c.field}:** ${c.before} ← ${c.after}`);
    // Discord field values cap at 1024 chars — chunk long diffs
    let chunk = [];
    let size = 0;
    let part = 0;
    const flush = () => {
      if (!chunk.length) return;
      part += 1;
      embed.addFields({
        name: part === 1 ? 'التغييرات (Before ← After)' : `التغييرات (تكملة ${part})`,
        value: chunk.join('\n').slice(0, 1024),
      });
      chunk = [];
      size = 0;
    };
    for (const line of lines) {
      if (size + line.length + 1 > 1000) flush();
      chunk.push(line);
      size += line.length + 1;
    }
    flush();
  }
  if (note) embed.addFields({ name: 'ملاحظة', value: cut(note, 500) });
  return embed;
}

// ---------- event helpers (fire-safe one-liners for the routes) ----------

// New order / new pricing request → orders log. Returns true when delivered
// so the caller can fall back to the legacy admin webhook.
export async function logOrderCreated(order, { serviceTitle, customerName, payable, notInGuild } = {}) {
  try {
    return await sendLog('orders', {
      embeds: [buildOrderCreatedEmbed(order, { serviceTitle, customerName, payable, notInGuild })],
    });
  } catch (err) {
    console.warn('[discord-log] logOrderCreated failed:', err.message);
    return false;
  }
}

export async function logTicketCreationFailed(order, reason) {
  try {
    return await sendLog('orders', {
      content: `⚠️ فشل إنشاء تذكرة الطلب **${order.orderNumber}** — ${cut(reason, 200) || 'سبب غير معروف'}\nلوحة الإدارة: ${adminOrderUrl(order)}`,
    });
  } catch (err) {
    console.warn('[discord-log] logTicketCreationFailed failed:', err.message);
    return false;
  }
}

export async function logOrderStatusChanged(order, oldStatus) {
  try {
    return await sendLog('orders', {
      content: `🔄 تغيّرت حالة الطلب **${order.orderNumber}**: ${STATUS_AR[oldStatus] || oldStatus} ← **${STATUS_AR[order.status] || order.status}**\nلوحة الإدارة: ${adminOrderUrl(order)}`,
    });
  } catch (err) {
    console.warn('[discord-log] logOrderStatusChanged failed:', err.message);
    return false;
  }
}

export async function logPriceApproved(order, { serviceTitle, customerName, adminName, previousAmount } = {}) {
  try {
    return await sendLog('orders', {
      embeds: [
        buildPriceApprovedEmbed(order, { serviceTitle, customerName, adminName, previousAmount }),
      ],
    });
  } catch (err) {
    console.warn('[discord-log] logPriceApproved failed:', err.message);
    return false;
  }
}

// A short line in the ORDERS log when a ticket is opened/closed for an order —
// the detailed embed lives in the tickets log (dual entry is deliberate: the
// event is part of both the order lifecycle and the ticket lifecycle).
export async function logOrderTicketLifecycle(order, text) {
  try {
    return await sendLog('orders', {
      content: `${text} — الطلب **${order.orderNumber}**\nلوحة الإدارة: ${adminOrderUrl(order)}`,
    });
  } catch (err) {
    console.warn('[discord-log] logOrderTicketLifecycle failed:', err.message);
    return false;
  }
}

// ---------- roles log ----------

export async function logRoleEvent({
  result, // 'success' | 'failure' | 'duplicate' | 'not_in_guild' | 'invalid_role'
  order,
  serviceTitle,
  roleId,
  roleName,
  discordUserId,
  trigger = 'تلقائي (بعد الدفع)',
  detail,
} = {}) {
  try {
    const titles = {
      success: '🎖️ مُنحت رتبة بعد الدفع',
      failure: '⚠️ فشل منح الرتبة',
      duplicate: '🔁 تخطي منح مكرر — الرتبة ممنوحة بالفعل',
      not_in_guild: '🚪 تعذر منح الرتبة — العميل ليس في السيرفر',
      invalid_role: '❓ تعذر منح الرتبة — الرتبة غير موجودة أو غير صالحة',
    };
    const colors = {
      success: COLORS.success,
      duplicate: COLORS.info,
      failure: COLORS.error,
      not_in_guild: COLORS.warn,
      invalid_role: COLORS.error,
    };
    const embed = baseLogEmbed(colors[result] || COLORS.warn, titles[result] || 'حدث رتبة')
      .addFields(
        { name: 'رقم الطلب', value: order?.orderNumber || '—', inline: true },
        { name: 'الخدمة', value: cut(serviceTitle || order?.serviceSnapshot?.title, 200) || '—', inline: true },
        { name: 'العميل (Discord ID)', value: discordUserId ? `<@${discordUserId}> (${discordUserId})` : '—', inline: true },
        {
          name: 'الرتبة',
          value: roleId ? `${roleName ? `${cut(roleName, 80)} — ` : ''}<@&${roleId}> (${roleId})` : '—',
          inline: true,
        },
        { name: 'نوع العملية', value: trigger, inline: true },
        { name: 'النتيجة', value: result === 'success' ? 'نجاح' : result === 'duplicate' ? 'تخطي (مكرر)' : 'فشل', inline: true }
      );
    if (detail) embed.addFields({ name: 'التفاصيل', value: cut(detail, 500) });
    if (order?._id) embed.addFields({ name: 'لوحة الإدارة', value: adminOrderUrl(order) });
    return await sendLog('roles', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logRoleEvent failed:', err.message);
    return false;
  }
}

// ONE embed for a whole role sync instead of one per role. A single payment
// used to produce up to five near-identical cards in the roles channel
// (Customer, Paid Customer, Pending removal, tier add, tier remove); they are
// one event to a human and are now reported as one.
export function buildRoleBundleEmbed({
  title,
  color = COLORS.success,
  order,
  serviceTitle,
  discordUserId,
  trigger,
  entries = [],
  detail,
} = {}) {
  const failed = entries.some((e) => e.ok === false);
  const embed = baseLogEmbed(failed ? COLORS.warn : color, title).addFields(
    { name: 'رقم الطلب', value: order?.orderNumber || '—', inline: true },
    {
      name: 'الخدمة',
      value: cut(serviceTitle || order?.serviceSnapshot?.title, 200) || '—',
      inline: true,
    },
    {
      name: 'العميل (Discord ID)',
      value: discordUserId ? `<@${discordUserId}> (${discordUserId})` : '—',
      inline: true,
    },
    { name: 'نوع العملية', value: trigger || '—', inline: true }
  );

  const lines = entries.slice(0, 20).map((e) => {
    const icon = e.ok === false ? '⚠️' : e.action === 'removed' ? '➖' : '➕';
    const what = e.ok === false ? 'فشل' : e.action === 'removed' ? 'أُزيلت' : 'مُنحت';
    return `${icon} **${cut(e.label, 80) || 'رتبة'}**: ${what}${e.roleId ? ` — <@&${e.roleId}>` : ''}`;
  });
  embed.addFields({
    name: `التغييرات (${entries.length})`,
    value: cut(lines.join('\n'), 1000) || 'لا تغييرات',
  });

  // Entries of one sync usually carry the SAME explanation (the stats that
  // triggered it) — show each distinct line once, never once per role
  const details = [...new Set([detail, ...entries.map((e) => e.detail)].filter(Boolean))];
  if (details.length) {
    embed.addFields({ name: 'التفاصيل', value: cut(details.join('\n'), 500) });
  }
  if (order?._id) embed.addFields({ name: 'لوحة الإدارة', value: adminOrderUrl(order) });
  return embed;
}

// No changes → no message at all. A sync that changed nothing is not an event.
export async function logRoleBundle(options = {}) {
  try {
    if (!options.entries?.length) return false;
    return await sendLog('roles', { embeds: [buildRoleBundleEmbed(options)] });
  } catch (err) {
    console.warn('[discord-log] logRoleBundle failed:', err.message);
    return false;
  }
}

// ---------- tickets log ----------

export async function logTicketEvent({ title, color = COLORS.info, fields = [], description } = {}) {
  try {
    const embed = baseLogEmbed(color, title);
    if (description) embed.setDescription(cut(description, 2000));
    if (fields.length) {
      embed.addFields(
        fields
          .filter((f) => f && f.name)
          .slice(0, 24)
          .map((f) => ({
            name: cut(f.name, 100),
            value: cut(f.value, 1000) || '—',
            inline: f.inline !== false,
          }))
      );
    }
    return await sendLog('tickets', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logTicketEvent failed:', err.message);
    return false;
  }
}

// ---------- payments log ----------

// Checkout session lifecycle → payments log
export async function logCheckoutSession(order, sessionId, { retry = false, reused = false } = {}) {
  try {
    // Reusing an already-open session is a no-op for the money: the customer
    // clicked "pay" again and got the same page back. Console only — the
    // payments channel is for events that changed something.
    if (reused) {
      console.log(`[payments] reused open checkout session for ${order.orderNumber}`);
      return false;
    }
    const what = retry ? '💳 أُنشئت جلسة دفع جديدة (إعادة محاولة)' : '💳 أُنشئت جلسة دفع';
    return await sendLog('payments', {
      content: `${what} للطلب **${order.orderNumber}** — ${money(order.amount, order.currency)} (الجلسة: ${shortId(sessionId)})`,
    });
  } catch (err) {
    console.warn('[discord-log] logCheckoutSession failed:', err.message);
    return false;
  }
}

export async function logCheckoutSessionFailed(order, reason) {
  try {
    return await sendLog('payments', {
      content: `🚫 فشل إنشاء جلسة الدفع للطلب **${order.orderNumber}** — ${cut(reason, 200) || 'سبب غير معروف'}\nلوحة الإدارة: ${adminOrderUrl(order)}`,
    });
  } catch (err) {
    console.warn('[discord-log] logCheckoutSessionFailed failed:', err.message);
    return false;
  }
}

export async function logPaymentSuccess(order) {
  try {
    const customer = await User.findById(order.user)
      .select('username globalName')
      .catch(() => null);
    return await sendLog('payments', {
      embeds: [
        buildPaymentSuccessEmbed(order, {
          serviceTitle: order.serviceSnapshot?.title,
          customerName: customer?.globalName || customer?.username,
        }),
      ],
    });
  } catch (err) {
    console.warn('[discord-log] logPaymentSuccess failed:', err.message);
    return false;
  }
}

export async function logPaymentMismatch(order, session, reason) {
  try {
    return await sendLog('payments', {
      embeds: [buildPaymentMismatchEmbed(order, session, reason)],
    });
  } catch (err) {
    console.warn('[discord-log] logPaymentMismatch failed:', err.message);
    return false;
  }
}

export async function logPaymentEvent(order, text) {
  try {
    return await sendLog('payments', {
      content: `${text} — الطلب **${order.orderNumber}**\nلوحة الإدارة: ${adminOrderUrl(order)}`,
    });
  } catch (err) {
    console.warn('[discord-log] logPaymentEvent failed:', err.message);
    return false;
  }
}

// ---------- admin actions log ----------

export async function logAdminAction(details) {
  try {
    return await sendLog('admin', { embeds: [buildAdminActionEmbed(details)] });
  } catch (err) {
    console.warn('[discord-log] logAdminAction failed:', err.message);
    return false;
  }
}

// ---------- auth log ----------

export async function logAuthEvent({ event, ok = true, username, discordId, role, reason } = {}) {
  try {
    const embed = baseLogEmbed(ok ? COLORS.success : COLORS.error, `🔐 ${event}`)
      .addFields(
        { name: 'النتيجة', value: ok ? 'نجاح' : 'فشل / رفض', inline: true },
        { name: 'المستخدم', value: cut(username, 100) || 'غير معروف', inline: true },
        { name: 'Discord ID', value: discordId || '—', inline: true }
      );
    if (role) embed.addFields({ name: 'الدور', value: role, inline: true });
    if (reason) embed.addFields({ name: 'السبب', value: cut(reason, 300), inline: false });
    return await sendLog('auth', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logAuthEvent failed:', err.message);
    return false;
  }
}

// ---------- security log ----------
// NEVER pass IPs, user agents, tokens or request bodies here.

export async function logSecurityEvent({ event, detail, discordId, path } = {}) {
  try {
    const embed = baseLogEmbed(COLORS.error, `🛡️ ${event}`);
    const fields = [];
    if (path) fields.push({ name: 'المسار', value: cut(path, 200), inline: true });
    if (discordId) fields.push({ name: 'Discord ID', value: String(discordId), inline: true });
    if (detail) fields.push({ name: 'التفاصيل', value: cut(detail, 500), inline: false });
    if (fields.length) embed.addFields(fields);
    return await sendLog('security', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logSecurityEvent failed:', err.message);
    return false;
  }
}

// ---------- media log ----------
// NEVER pass AWS keys or signed URLs here. Plain object keys are fine.

export async function logMediaEvent({ event, ok = true, entity, objectKey, detail } = {}) {
  try {
    const embed = baseLogEmbed(ok ? COLORS.success : COLORS.error, `🖼️ ${event}`)
      .addFields({ name: 'النتيجة', value: ok ? 'نجاح' : 'فشل', inline: true });
    if (entity) embed.addFields({ name: 'العنصر', value: cut(entity, 200), inline: true });
    if (objectKey) embed.addFields({ name: 'S3 Key', value: cut(objectKey, 300), inline: false });
    if (detail) embed.addFields({ name: 'التفاصيل', value: cut(detail, 500), inline: false });
    return await sendLog('media', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logMediaEvent failed:', err.message);
    return false;
  }
}

// ---------- errors log ----------

export async function logError({ module, operation, err, ref } = {}) {
  try {
    const safe = sanitizeError(err);
    const embed = baseLogEmbed(COLORS.error, '🚨 خطأ تقني')
      .addFields(
        { name: 'Error name', value: safe.name || '—', inline: true },
        { name: 'Error code', value: safe.code || '—', inline: true },
        { name: 'الوحدة', value: cut(module, 150) || '—', inline: true },
        { name: 'العملية', value: cut(operation, 200) || '—', inline: true }
      );
    if (ref) embed.addFields({ name: 'المرجع', value: cut(ref, 100), inline: true });
    embed.addFields({ name: 'الرسالة', value: safe.message || '—', inline: false });
    return await sendLog('errors', { embeds: [embed] });
  } catch (e) {
    console.warn('[discord-log] logError failed:', e.message);
    return false;
  }
}

// ---------- system log ----------

export async function logSystemEvent({ title, ok = true, lines = [] } = {}) {
  try {
    const embed = baseLogEmbed(ok ? COLORS.info : COLORS.error, `🤖 ${title}`);
    if (lines.length) embed.setDescription(cut(lines.join('\n'), 3900));
    return await sendLog('system', { embeds: [embed] });
  } catch (err) {
    console.warn('[discord-log] logSystemEvent failed:', err.message);
    return false;
  }
}
