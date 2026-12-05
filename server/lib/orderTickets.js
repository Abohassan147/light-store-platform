import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
} from 'discord.js';
import { buildOrderTicketChannelName } from './ticketChannelName.js';
import { orderItems, orderItemsLabel } from './orderItems.js';
import { applyPaidRoles } from './orderRoles.js';
import Order from '../models/Order.js';
import Service from '../models/Service.js';
import User from '../models/User.js';
import { client, botReady, getGuild } from './discordBot.js';
import {
  COLORS,
  TICKET_TYPE_KEYS,
  logTicketCreationFailed,
  logTicketEvent,
  logRoleEvent,
  logError,
} from './discordLog.js';
import { dt, resolveLocale, statusLabel, payLabel } from './discordI18n.js';

// Website ↔ Discord bridge for orders: private ticket channels and the
// paid-role grant. Order/payment log messages live in lib/discordLog.js.
// Every export fails safe: orders and webhooks never depend on Discord
// succeeding.

const GOLD = 0xd4af37;

const cut = (text, max) => {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const clientHome = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');

// Channel naming (quote-/order-<year>-<seq>[-service]) lives in
// lib/ticketChannelName.js. The kind is passed EXPLICITLY by each caller and
// never derived from payment state — a quote-* channel keeps its name even
// after the order is paid.

// Discord rejects an embed with more than 25 fields, any field over 1024
// chars, or more than 6000 chars total. A 10-line cart with per-item answers
// gets close enough that the limit deserves a guard rather than arithmetic in
// a comment. Adds the field if it fits; returns false once the budget is out.
const EMBED_MAX_FIELDS = 20; // below Discord's 25, leaving room for the overflow notice
const EMBED_MAX_CHARS = 5500; // below Discord's 6000

function addFieldSafely(embed, field, budget) {
  const cost = String(field.name).length + String(field.value).length;
  if (budget.fields + 1 > EMBED_MAX_FIELDS || budget.chars + cost > EMBED_MAX_CHARS) return false;
  embed.addFields(field);
  budget.fields += 1;
  budget.chars += cost;
  return true;
}

const formatAnswers = (answers = []) =>
  answers.map((a) => `**${cut(a.question, 150)}:** ${cut(a.answer, 300)}`).join('\n');

// `locale` renders the CUSTOMER's language ('ar' | 'en'); the default 'ar'
// output is byte-identical to what this embed has always produced.
export function buildTicketEmbed(order, service, locale = 'ar') {
  const lc = resolveLocale(locale);
  const items = orderItems(order);
  const multi = items.length > 1;
  const budget = { fields: 0, chars: 0 };

  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle(dt(lc, 'ticket.title', { orderNumber: order.orderNumber }))
    .setTimestamp(new Date());

  addFieldSafely(embed, { name: dt(lc, 'ticket.orderNumber'), value: order.orderNumber, inline: true }, budget);

  if (multi) {
    // 1) تصميم شعار ×2 — $40
    const list = items
      .map((item, i) => {
        const title = cut(item.serviceSnapshot?.title || dt(lc, 'ticket.serviceFallback'), 60);
        const qty = Number(item.quantity) || 1;
        const total = item.pricing?.lineTotal;
        const money = total ? ` — ${total} ${order.currency}` : '';
        return `${i + 1}) ${title}${qty > 1 ? ` ×${qty}` : ''}${money}`;
      })
      .join('\n');
    addFieldSafely(embed, { name: dt(lc, 'ticket.services'), value: cut(list, 1024) }, budget);
    addFieldSafely(embed, { name: dt(lc, 'ticket.serviceCount'), value: String(items.length), inline: true }, budget);
    addFieldSafely(
      embed,
      {
        name: dt(lc, 'ticket.totalUnits'),
        value: String(items.reduce((t, i) => t + (Number(i.quantity) || 1), 0)),
        inline: true,
      },
      budget
    );
  } else {
    // Byte-identical to what a single-service ticket has always shown
    addFieldSafely(
      embed,
      { name: dt(lc, 'ticket.service'), value: cut(items[0]?.serviceSnapshot?.title || service?.title, 200) || '—', inline: true },
      budget
    );
  }

  addFieldSafely(
    embed,
    { name: dt(lc, 'ticket.orderStatus'), value: statusLabel(lc, order.status), inline: true },
    budget
  );
  addFieldSafely(
    embed,
    {
      name: dt(lc, 'ticket.paymentStatus'),
      value: `${payLabel(lc, order.paymentStatus)}${order.amount ? ` — ${order.amount} ${order.currency}` : ''}`,
      inline: true,
    },
    budget
  );

  if (order.customerNote) {
    addFieldSafely(
      embed,
      { name: dt(lc, 'ticket.customerNote'), value: cut(order.customerNote, 1000) },
      budget
    );
  }

  // Answers are per service, so a cart gets one detail field per item
  let truncated = false;
  for (const item of items) {
    const answers = formatAnswers(item.answers);
    if (!answers) continue;
    const name = multi
      ? dt(lc, 'ticket.itemDetails', { title: cut(item.serviceSnapshot?.title || dt(lc, 'ticket.serviceFallback'), 200) })
      : dt(lc, 'ticket.orderDetails');
    if (!addFieldSafely(embed, { name, value: cut(answers, 1000) }, budget)) {
      truncated = true;
      break;
    }
  }

  const adminUrl = `${clientHome()}/admin/orders/${order._id}`;
  if (truncated) {
    embed.addFields({ name: '…', value: dt(lc, 'ticket.truncated', { url: adminUrl }) });
  } else {
    embed.addFields({ name: dt(lc, 'ticket.adminPanel'), value: adminUrl });
  }
  return embed;
}

// Opens the private ticket channel for an order. `kind` decides the channel
// name prefix: 'quote' (ticket opened at quote-request time) or 'order'
// (ticket opened after a verified payment).
// Returns { created, channelId, url, notInGuild } — the caller persists the
// ids. Never throws.
export async function createOrderTicket(order, service, user, { kind = 'quote' } = {}) {
  try {
    // `reason` lets the order flow decide whether an in-site conversation
    // should take the ticket's place: 'ticket-disabled' and 'duplicate' mean
    // "deliberately no channel", everything else means "no channel POSSIBLE".
    if (!botReady()) return { created: false, reason: 'bot-unavailable' };
    if (service.autoCreateTicket === false) return { created: false, reason: 'ticket-disabled' };
    // Duplicate guard: one ticket per order, ever
    if (order.discordTicketChannelId) return { created: false, reason: 'duplicate' };
    if (!user?.discordId) return { created: false, reason: 'no-discord' };

    const guild = await getGuild();
    if (!guild) return { created: false, reason: 'bot-unavailable' };

    let member = null;
    try {
      member = await guild.members.fetch(user.discordId);
    } catch {
      member = null;
    }
    if (!member) return { created: false, notInGuild: true, reason: 'not-in-guild' };

    const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;
    const memberPerms = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AttachFiles,
    ];
    // Explicit overwrites replace category inheritance: hidden from everyone,
    // visible only to the customer, the staff role and the bot itself.
    const permissionOverwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: member.id, allow: memberPerms },
      {
        id: client.user.id,
        allow: [
          ...memberPerms,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ManageChannels,
        ],
      },
    ];
    if (staffRoleId) {
      permissionOverwrites.push({
        id: staffRoleId,
        allow: [...memberPerms, PermissionFlagsBits.EmbedLinks],
      });
    }

    // Service from the ORDER SNAPSHOT first (so a later admin rename never
    // changes ticket names). A cart is named after its first service + "وأكثر".
    // The customer's saved site language decides the ticket language; staff
    // logs further down stay Arabic regardless.
    const locale = resolveLocale(user?.locale);
    const items = orderItems(order);
    const cartLabel =
      items.length > 1
        ? dt(locale, 'ticket.andMore', { title: order.serviceSnapshot?.title || service.title })
        : order.serviceSnapshot?.title || service.title;

    const channel = await guild.channels.create({
      name: buildOrderTicketChannelName({
        kind,
        orderNumber: order.orderNumber,
        serviceName: cartLabel,
      }),
      type: ChannelType.GuildText,
      parent: process.env.DISCORD_TICKET_CATEGORY_ID || undefined,
      topic:
        items.length > 1
          ? dt(locale, 'ticket.topicCart', {
              orderNumber: order.orderNumber,
              label: cut(cartLabel, 80),
              count: items.length,
            })
          : dt(locale, 'ticket.topicSingle', {
              orderNumber: order.orderNumber,
              title: cut(service.title, 100),
            }),
      permissionOverwrites,
      reason: `Ticket for order ${order.orderNumber}`,
    });

    // Close button — handled in ticketPanel.js (lso: namespace, order tickets)
    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`lso:close:${order._id}`)
        .setLabel(dt(locale, 'ticket.closeButton'))
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger)
    );

    // Only the ticket owner is allowed to be pinged — customer notes can
    // contain @everyone/@role text and it must stay inert
    await channel.send({
      content: dt(locale, 'ticket.welcome', { memberId: member.id }),
      embeds: [buildTicketEmbed(order, service, locale)],
      components: [closeRow],
      allowedMentions: { users: [member.id] },
    });

    // Detailed embed → tickets-log; the orders-log entry is the order-created
    // embed itself, which carries the ticket channel mention
    logTicketEvent({
      title: '🎫 فُتحت تذكرة طلب من الموقع',
      color: COLORS.success,
      fields: [
        { name: 'النوع', value: TICKET_TYPE_KEYS.website },
        { name: 'الطلب', value: order.orderNumber },
        {
          name: items.length > 1 ? 'الخدمات' : 'الخدمة',
          value: cut(orderItemsLabel(order) || service.title, 200),
        },
        { name: 'العميل', value: `<@${member.id}> (${member.id})` },
        { name: 'القناة', value: `<#${channel.id}>` },
      ],
    }).catch(() => {});

    return {
      created: true,
      channelId: channel.id,
      url: `https://discord.com/channels/${guild.id}/${channel.id}`,
    };
  } catch (err) {
    console.warn(`Discord ticket creation failed for ${order.orderNumber}:`, err.message);
    // Orders-log alert (fire-safe) — a naming/permission problem must be
    // visible to staff, but can never block the order itself. The technical
    // detail additionally goes to the errors log.
    logTicketCreationFailed(order, err.message).catch(() => {});
    logError({
      module: 'lib/orderTickets.js',
      operation: 'create order ticket channel',
      err,
      ref: order.orderNumber,
    }).catch(() => {});
    return { created: false, reason: 'error' };
  }
}

// Atomic claim for ticket creation on an order that has none yet. Stripe
// redelivers webhooks and the customer-facing reopen endpoint can be hit from
// two devices at once — whoever wins this claim creates the ONE channel.
// A claim older than TICKET_CREATE_CLAIM_STALE_MS is considered dead (the
// server crashed between claim and channel creation) and may be re-taken, so
// a paid order can never be stranded ticketless forever.
export const TICKET_CREATE_CLAIM_STALE_MS = 10 * 60 * 1000;

export async function claimTicketCreation(orderId, now = new Date()) {
  const stale = new Date(now.getTime() - TICKET_CREATE_CLAIM_STALE_MS);
  return Order.findOneAndUpdate(
    {
      _id: orderId,
      discordTicketChannelId: '',
      $or: [{ ticketCreateClaimedAt: null }, { ticketCreateClaimedAt: { $lt: stale } }],
    },
    { $set: { ticketCreateClaimedAt: now } }
  );
}

export const releaseTicketCreationClaim = (orderId) =>
  Order.updateOne({ _id: orderId }, { $set: { ticketCreateClaimedAt: null } }).catch(() => {});

// The ONE code path that gives an order its communication channel: Discord
// ticket first, in-site conversation as the fallback when no channel is
// POSSIBLE (no Discord account, not in guild, bot down). Mutates and saves
// `order`. `kind` names the channel ('quote' | 'order') and always comes from
// the caller. Never throws.
// Returns { created, url, notInGuild, conversationCreated, reason }.
export async function ensureOrderTicket(order, service, customer, { kind = 'quote' } = {}) {
  const result = { created: false, url: '', notInGuild: false, conversationCreated: false, reason: '' };
  try {
    const ticket = await createOrderTicket(order, service, customer, { kind });
    result.reason = ticket.reason || '';
    if (ticket.created) {
      order.discordTicketChannelId = ticket.channelId;
      order.discordTicketUrl = ticket.url;
      order.ticketCreatedAt = new Date();
      await order.save({ validateModifiedOnly: true });
      result.created = true;
      result.url = ticket.url;
      return result;
    }
    if (ticket.notInGuild) result.notInGuild = true;
    // In-site fallback, skipped when the absence of a channel is deliberate
    // (ticket-disabled/duplicate) or a conversation already exists.
    if (!['ticket-disabled', 'duplicate'].includes(ticket.reason) && !order.chatConversationId) {
      const { createOrderConversation } = await import('./chat.js');
      const conversation = await createOrderConversation(order, customer);
      if (conversation) {
        order.chatConversationId = conversation._id;
        await order.save({ validateModifiedOnly: true });
        result.conversationCreated = true;
      }
    }
  } catch (err) {
    console.warn(`Ticket flow failed for ${order.orderNumber}:`, err.message);
    logError({
      module: 'lib/orderTickets.js',
      operation: 'ensure order ticket',
      err,
      ref: order.orderNumber,
    }).catch(() => {});
  }
  return result;
}

// Called (fire-and-forget) by the Stripe webhook after an order is saved as
// paid. Creates the ticket (payable orders no longer get one before payment),
// posts the confirmation, and grants the service role. This is the ONLY code
// path that ever grants a role — payment is already verified by the webhook
// signature before we get here. A Discord failure must never bubble up: the
// payment is already committed, so every step below is individually fire-safe.
export async function onOrderPaid(orderId) {
  const order = await Order.findById(orderId);
  if (!order || order.paymentStatus !== 'paid') return;

  // Deferred ticket creation: a payable order reaches its first payment with
  // no channel at all. The claim (with stale-recovery) makes redeliveries
  // race-safe; the loser simply leaves the winner to it.
  if (!order.discordTicketChannelId && !order.chatConversationId) {
    const claim = await claimTicketCreation(order._id);
    if (claim) {
      try {
        const [service, customer] = await Promise.all([
          Service.findById(order.service),
          User.findById(order.user),
        ]);
        const ensured = await ensureOrderTicket(order, service, customer, { kind: 'order' });
        if (ensured.created) {
          // The fresh embed already shows the paid status — stamping the
          // notice here suppresses a redundant "payment confirmed" message.
          await Order.updateOne(
            { _id: order._id, ticketPaidNoticeAt: null },
            { $set: { ticketPaidNoticeAt: new Date() } }
          ).catch(() => {});
        } else if (
          !ensured.conversationCreated &&
          !['ticket-disabled', 'duplicate'].includes(ensured.reason)
        ) {
          // Paid customer with NO communication channel at all — release the
          // claim (so redelivery/admin retry can finish the job) and surface
          // it to staff.
          await releaseTicketCreationClaim(order._id);
          await Order.updateOne(
            { _id: order._id, needsAdminReview: { $ne: true } },
            {
              $set: {
                needsAdminReview: true,
                adminReviewReason: `تعذر إنشاء تذكرة/محادثة بعد الدفع (${ensured.reason || 'غير معروف'}) — أعد المحاولة من زر التذكرة في لوحة الإدارة`,
              },
            }
          ).catch(() => {});
        }
      } catch (err) {
        await releaseTicketCreationClaim(order._id);
        console.warn(`Post-payment ticket creation failed for ${order.orderNumber}:`, err.message);
        logError({
          module: 'lib/orderTickets.js',
          operation: 'create ticket after payment',
          err,
          ref: order.orderNumber,
        }).catch(() => {});
      }
    }
  }

  // Orders whose channel is an in-site conversation (customer without a
  // Discord ticket): the paid confirmation goes there, and must not depend on
  // the bot being up. Same ticketPaidNoticeAt atomic claim as the Discord
  // path — the two paths are mutually exclusive, so they can share the lock.
  if (!order.discordTicketChannelId && order.chatConversationId) {
    const claim = await Order.findOneAndUpdate(
      { _id: order._id, ticketPaidNoticeAt: null },
      { $set: { ticketPaidNoticeAt: new Date() } }
    );
    if (claim) {
      try {
        const { postSystemMessage } = await import('./chat.js');
        await postSystemMessage(
          order.chatConversationId,
          `✅ تم تأكيد الدفع للطلب ${order.orderNumber} عبر Stripe — سيبدأ فريقنا العمل على طلبك.`,
          { systemCode: 'payment_confirmed', systemParams: { orderNumber: order.orderNumber } }
        );
      } catch (err) {
        await Order.updateOne(
          { _id: order._id },
          { $set: { ticketPaidNoticeAt: null } }
        ).catch(() => {});
        console.warn(`Chat paid-update failed for ${order.orderNumber}:`, err.message);
        logError({
          module: 'lib/orderTickets.js',
          operation: 'post paid confirmation in site chat',
          err,
          ref: order.orderNumber,
        }).catch(() => {});
      }
    } else {
      console.log(`[chat] paid notice already posted for ${order.orderNumber} — duplicate delivery`);
    }
  }

  if (!botReady()) return;
  const [service, user] = await Promise.all([
    Service.findById(order.service),
    // locale: the paid notice below renders in the customer's language
    User.findById(order.user).select('discordId locale'),
  ]);
  const guild = await getGuild();
  if (!guild) return;

  if (order.discordTicketChannelId) {
    // Atomic claim, same discipline as every other effect in this flow. Two
    // webhook deliveries racing each other both read a still-pending order and
    // both reach this point, so without the claim the CUSTOMER sees the
    // payment confirmed twice inside their own ticket. Released on failure so
    // a redelivery can still deliver the notice.
    const claim = await Order.findOneAndUpdate(
      { _id: order._id, ticketPaidNoticeAt: null },
      { $set: { ticketPaidNoticeAt: new Date() } }
    );
    if (!claim) {
      console.log(`[tickets] paid notice already posted for ${order.orderNumber} — duplicate delivery`);
    } else {
      try {
        const channel = await guild.channels.fetch(order.discordTicketChannelId);
        if (channel?.isTextBased()) {
          await channel.send({
            content: dt(resolveLocale(user?.locale), 'payment.confirmed', {
              orderNumber: order.orderNumber,
            }),
            allowedMentions: { parse: [] },
          });
        }
      } catch (err) {
        await Order.updateOne(
          { _id: order._id },
          { $set: { ticketPaidNoticeAt: null } }
        ).catch(() => {});
        console.warn(`Discord ticket paid-update failed for ${order.orderNumber}:`, err.message);
        logError({
          module: 'lib/orderTickets.js',
          operation: 'post paid confirmation in ticket',
          err,
          ref: order.orderNumber,
        }).catch(() => {});
      }
    }
  }

  // Customer-lifecycle bundle (Customer + Paid Customer + pending cleanup +
  // loyalty tiers) — independent of the per-service role config, idempotent
  // inside (atomic claim), fire-safe.
  applyPaidRoles(order, user, { guild }).catch((err) =>
    console.warn(`Paid roles flow failed for ${order.orderNumber}:`, err.message)
  );

  // Service role: shared with the admin retry endpoint — see grantServiceRole
  await grantServiceRole(order, service, user, { guild });
}

// Grants the order's SERVICE role after a verified payment. The ORDER
// SNAPSHOT decides which role this order grants — re-mapping the service
// later never changes an existing order (pre-snapshot orders fall back to the
// live service value). Requires the service's autoGrantRoleOnPayment opt-in.
// Idempotent via the discordRoleGranted atomic claim (released on failure so
// webhook redelivery or the admin retry can finish the job). Never throws.
// Which roles does this order earn? One entry per DISTINCT role, from the
// lines whose service still opts in via autoGrantRoleOnPayment.
// A single-item order takes the caller-supplied service and issues no extra
// query — byte-identical to the pre-cart behavior.
async function resolveRolePlan(order, service) {
  const items = orderItems(order);

  if (items.length <= 1) {
    const roleId = order.serviceSnapshot?.discordRoleId || service?.discordRoleId;
    if (!roleId || service?.autoGrantRoleOnPayment !== true) return [];
    return [{ roleId, serviceTitle: order.serviceSnapshot?.title || service?.title }];
  }

  // The opt-in is read LIVE (an admin who turns auto-grant off means it), but
  // WHICH role each line grants comes from its snapshot.
  const services = await Service.find({ _id: { $in: items.map((i) => i.service) } }).select(
    'discordRoleId autoGrantRoleOnPayment title'
  );
  const byId = new Map(services.map((s) => [String(s._id), s]));

  const plan = [];
  const seen = new Set();
  for (const item of items) {
    const live = byId.get(String(item.service));
    if (live?.autoGrantRoleOnPayment !== true) continue;
    const roleId = item.serviceSnapshot?.discordRoleId || live.discordRoleId;
    if (!roleId || seen.has(roleId)) continue;
    seen.add(roleId);
    plan.push({ roleId, serviceTitle: item.serviceSnapshot?.title || live.title });
  }
  return plan;
}

export async function grantServiceRole(order, service, user, { guild: injectedGuild, trigger = 'تلقائي (بعد الدفع)' } = {}) {
  if (!user?.discordId) return { done: false, reason: 'no-discord-id' };

  const plan = await resolveRolePlan(order, service);
  if (!plan.length) {
    // Distinguishing the two keeps the admin retry endpoint's messages honest
    const anyRole = order.serviceSnapshot?.discordRoleId || service?.discordRoleId;
    return { done: false, reason: anyRole ? 'auto-grant-disabled' : 'no-role-configured' };
  }

  const guild = injectedGuild || (await getGuild());
  if (!guild) return { done: false, reason: 'bot-unavailable' };

  const contextFor = (entry) => ({
    order,
    serviceTitle: entry.serviceTitle,
    roleId: entry.roleId,
    discordUserId: user.discordId,
    trigger,
  });

  // ONE atomic claim for the whole pass, so duplicate webhook events can never
  // double-grant. Released below on any failure, which means a retry may
  // re-add roles that already landed — member.roles.add treats that as a
  // no-op, and "grant the set again" is far simpler than tracking which of N
  // roles failed.
  const claim = await Order.findOneAndUpdate(
    { _id: order._id, discordRoleGranted: { $ne: true } },
    { $set: { discordRoleGranted: true } }
  );
  if (!claim) {
    // Stripe redelivers events routinely, so this branch is hit on ordinary
    // days. "The role was already granted" is the absence of an event — it
    // belongs in the console, not as a 🔁 card in the roles channel.
    console.log(`[roles] service role already granted for ${order.orderNumber} — duplicate delivery`);
    return { done: false, reason: 'already-granted' };
  }

  const release = () =>
    Order.updateOne({ _id: order._id }, { $set: { discordRoleGranted: false } }).catch(() => {});

  let current = plan[0];
  try {
    const member = await guild.members.fetch(user.discordId).catch(() => null);
    if (!member) {
      // Release the claim — the grant can be retried once the customer joins
      await release();
      await logRoleEvent({
        ...contextFor(current),
        result: 'not_in_guild',
        detail: 'العميل غير موجود في السيرفر — لم تُمنح الرتبة، أعد المحاولة بعد انضمامه',
      });
      return { done: false, reason: 'not-in-guild' };
    }

    const granted = [];
    for (const entry of plan) {
      current = entry;
      const roleName = guild.roles.cache.get(entry.roleId)?.name || '';
      await member.roles.add(entry.roleId, `Verified Stripe payment — order ${order.orderNumber}`);
      granted.push(entry.roleId);
      await logRoleEvent({ ...contextFor(entry), result: 'success', roleName });
    }

    // Record what was ACTUALLY granted so a refund takes back exactly that,
    // instead of re-deriving it from services that may have changed since.
    await Order.updateOne(
      { _id: order._id },
      { $addToSet: { grantedRoleIds: { $each: granted } } }
    ).catch(() => {});

    return { done: true, roleId: granted[0], roleIds: granted };
  } catch (err) {
    // Release the claim so the grant can be retried (webhook redelivery or
    // manual admin action) once the cause — hierarchy, missing role — is fixed
    await release();
    console.warn(`Discord role grant failed for ${order.orderNumber}:`, err.message);
    const unknownRole = /unknown role/i.test(err.message || '');
    await logRoleEvent({
      ...contextFor(current),
      result: unknownRole ? 'invalid_role' : 'failure',
      detail: unknownRole
        ? 'Role ID غير موجود في السيرفر — راجع discordRoleId في إعدادات الخدمة'
        : 'تحقق من صلاحية Manage Roles وأن رتبة البوت أعلى من الرتبة الممنوحة',
    });
    // Technical detail (Missing Permissions, hierarchy…) → errors log
    logError({
      module: 'lib/orderTickets.js',
      operation: 'grant paid role',
      err,
      ref: order.orderNumber,
    }).catch(() => {});
    return { done: false, reason: 'error' };
  }
}
