import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import mongoose from 'mongoose';
import ManualTicketTranscript from '../models/ManualTicketTranscript.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
// discordBot.js imports THIS module (to register the handlers), so this is a
// cycle. It is safe: both bindings are hoisted function declarations and are
// only ever called at runtime, never while the modules are evaluating.
import { botReady, getGuild } from './discordBot.js';
import { dt, resolveLocale } from './discordI18n.js';
import {
  COLORS,
  TICKET_TYPE_KEYS,
  logTicketEvent,
  logSecurityEvent,
  logOrderTicketLifecycle,
  logError,
} from './discordLog.js';

// Ticket interactions: the /setup-tickets panel with its 4 open-ticket
// buttons, plus the close flows for BOTH ticket kinds — manual panel tickets
// (lsp:*) and website order tickets (lso:close:<orderId>, button posted by
// orderTickets.js). Order ticket CREATION stays in orderTickets.js; only the
// close interaction is handled here. No roles are ever granted here.
//
// Logging: ticket lifecycle → tickets-log; rejected/misused interactions →
// security-log; technical failures → errors-log. Never any other channel.
//
// Open-ticket state lives in the channels themselves (no DB): a panel ticket
// is any channel whose topic starts with "lsp-ticket" and carries
// "owner:<userId>". Closing saves a full transcript to MongoDB and THEN
// deletes the channel (never before the save succeeds) — which is also what
// frees the user to open a new ticket.

const GOLD = 0xd4af37;

const TICKET_TYPES = {
  order: { label: 'طلب خدمة', emoji: '🛒', style: ButtonStyle.Primary },
  support: { label: 'دعم فني', emoji: '🛠️', style: ButtonStyle.Secondary },
  inquiry: { label: 'استفسار', emoji: '❓', style: ButtonStyle.Secondary },
  payment: { label: 'مشكلة دفع', emoji: '💳', style: ButtonStyle.Danger },
};

// Newest messages kept when a ticket exceeds this — keeps transcript
// documents far below Mongo's 16MB limit
const MAX_TRANSCRIPT_MESSAGES = 2000;

// Per-user lock so a double-click can't create two channels while the first
// creation is still in flight
const creating = new Set();
// Per-channel lock so a double-click can't run two close flows concurrently
const closing = new Set();

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

const sanitizeName = (username, fallback) =>
  String(username || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || fallback;

// Guild-scoped registration (instant, never global). Returns true on success;
// failure only warns (and reports to the errors log).
export async function registerTicketCommands(client) {
  try {
    const command = new SlashCommandBuilder()
      .setName('setup-tickets')
      .setDescription('نشر لوحة فتح التذاكر في هذه القناة (للإدارة فقط)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
    await client.application.commands.set([command.toJSON()], process.env.DISCORD_GUILD_ID);
    console.log('Ticket panel command registered (/setup-tickets)');
    return true;
  } catch (err) {
    console.warn('Ticket panel command registration failed:', err.message);
    logError({
      module: 'lib/ticketPanel.js',
      operation: 'register slash commands',
      err,
    }).catch(() => {});
    return false;
  }
}

async function handleSetupCommand(interaction) {
  // Discord already hides the command from non-admins, but default permissions
  // can be overridden in server settings — re-check at runtime
  if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    logSecurityEvent({
      event: 'محاولة استخدام أمر /setup-tickets بدون صلاحية إدارة',
      discordId: interaction.user?.id,
      detail: 'الأمر متاح للإدارة فقط — رُفض التنفيذ',
    }).catch(() => {});
    return interaction.reply(ephemeral('هذا الأمر متاح للإدارة فقط'));
  }

  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle('🎫 مركز التذاكر — LIGHT STORE')
    .setDescription(
      [
        'اختر نوع التذكرة وسيفتح لك البوت قناة خاصة مع فريقنا:',
        '',
        '🛒 **طلب خدمة** — لطلب خدمة جديدة أو تسعير',
        '🛠️ **دعم فني** — مشكلة في خدمة مستلمة',
        '❓ **استفسار** — سؤال عام قبل الطلب',
        '💳 **مشكلة دفع** — مشكلة في عملية دفع أو فاتورة',
      ].join('\n')
    );

  const row = new ActionRowBuilder().addComponents(
    Object.entries(TICKET_TYPES).map(([key, t]) =>
      new ButtonBuilder()
        .setCustomId(`lsp:open:${key}`)
        .setLabel(t.label)
        .setEmoji(t.emoji)
        .setStyle(t.style)
    )
  );

  await interaction.channel.send({ embeds: [embed], components: [row] });
  logTicketEvent({
    title: '🧰 نُشرت لوحة التذاكر',
    color: COLORS.info,
    fields: [
      { name: 'بواسطة', value: `<@${interaction.user.id}> (${interaction.user.id})` },
      { name: 'القناة', value: `<#${interaction.channel.id}>` },
    ],
  }).catch(() => {});
  return interaction.reply(ephemeral('تم نشر لوحة التذاكر ✔'));
}

// What makes a channel an OPEN panel ticket owned by a given user. Closed
// tickets are deleted (after their transcript is saved), so they naturally
// stop matching; legacy closed-… renamed channels from the old behavior don't
// match either.
const isOpenPanelTicketFor = (channel, userId) =>
  !!channel &&
  channel.type === ChannelType.GuildText &&
  channel.name.startsWith('ticket-') &&
  channel.topic?.startsWith('lsp-ticket') &&
  channel.topic.includes(`owner:${userId}`);

// One open manual ticket per user total.
async function findOpenTicket(guild, userId) {
  const channels = await guild.channels.fetch();
  return channels.find((c) => isOpenPanelTicketFor(c, userId)) || null;
}

// How many panel tickets this Discord user currently has open — read by the
// checkout abuse gate (lib/abuseLimits.js), which runs on EVERY order attempt.
//
// Deliberately reads guild.channels.cache instead of .fetch(): discord.js
// populates that cache on GUILD_CREATE and keeps it current from channel
// create/delete events, so this is a synchronous in-memory filter with zero
// API calls. A .fetch() per checkout would be a real Discord rate-limit
// exposure on the store's hottest path.
//
// Trade-offs, both intentional:
//   · eventually consistent — a channel deleted moments ago may still count
//   · FAILS OPEN (returns 0) when the bot is unavailable — a Discord outage
//     must never lock a paying customer out of checkout
export async function countOpenPanelTickets(discordUserId) {
  if (!discordUserId || !botReady()) return 0;
  try {
    const guild = await getGuild();
    if (!guild) return 0;
    return guild.channels.cache.filter((c) => isOpenPanelTicketFor(c, discordUserId)).size;
  } catch {
    return 0;
  }
}

// Channel-creation core shared by the panel buttons and the staff
// "convert question to ticket" action. `user` is a discord.js User;
// `seedText` (optional) is posted right after the welcome — e.g. the original
// question a converted ticket starts from. Returns the created channel.
async function createPanelTicketChannel(guild, clientUser, user, type, { seedText = '' } = {}) {
  const ticketType = TICKET_TYPES[type];
  const userId = user.id;
  const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;
  const memberPerms = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
  ];
  const permissionOverwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: userId, allow: memberPerms },
    {
      id: clientUser.id,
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

  const channel = await guild.channels.create({
    name: `ticket-${type}-${sanitizeName(user.username, userId)}`,
    type: ChannelType.GuildText,
    parent: process.env.DISCORD_TICKET_CATEGORY_ID || undefined,
    topic: `lsp-ticket owner:${userId} type:${type}`,
    permissionOverwrites,
    reason: `Panel ticket (${type}) for ${user.tag}`,
  });

  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle(`🎫 تذكرة ${ticketType.label}`)
    .setDescription('اكتب تفاصيل طلبك هنا وسيرد عليك فريقنا في أقرب وقت.')
    .setTimestamp(new Date());

  const closeRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('lsp:close')
      .setLabel('إغلاق التذكرة')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Secondary)
  );

  // Only the ticket owner may be pinged — nothing else in the message can
  await channel.send({
    content: `أهلاً <@${userId}>!`,
    embeds: [embed],
    components: [closeRow],
    allowedMentions: { users: [userId] },
  });
  if (seedText) {
    await channel
      .send({
        content: `**السؤال الأصلي:**\n>>> ${String(seedText).slice(0, 1500)}`,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }
  return channel;
}

async function handleOpenTicket(interaction, type, { seedText = '' } = {}) {
  const ticketType = TICKET_TYPES[type];
  if (!ticketType || !interaction.inGuild()) return;

  const userId = interaction.user.id;
  if (creating.has(userId)) {
    return interaction.reply(ephemeral('جارٍ إنشاء تذكرتك — لحظة من فضلك'));
  }
  creating.add(userId);
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild;

    const existing = await findOpenTicket(guild, userId);
    if (existing) {
      logTicketEvent({
        title: '🔁 مُنعت تذكرة مكررة',
        color: COLORS.warn,
        fields: [
          { name: 'العضو', value: `<@${userId}> (${userId})` },
          { name: 'نوع التذكرة المطلوبة', value: TICKET_TYPE_KEYS[type] || type },
          { name: 'التذكرة المفتوحة بالفعل', value: `<#${existing.id}>` },
        ],
      }).catch(() => {});
      return interaction.editReply(`لديك تذكرة مفتوحة بالفعل: <#${existing.id}> — أغلقها أولاً لفتح تذكرة جديدة`);
    }

    const channel = await createPanelTicketChannel(
      guild,
      interaction.client.user,
      interaction.user,
      type,
      { seedText }
    );
    const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;

    logTicketEvent({
      title: '🎫 فُتحت تذكرة يدوية',
      color: COLORS.success,
      fields: [
        { name: 'النوع', value: `${ticketType.label} (${TICKET_TYPE_KEYS[type] || type})` },
        { name: 'صاحب التذكرة', value: `<@${userId}> (${userId})` },
        { name: 'القناة', value: `<#${channel.id}>` },
        ...(process.env.DISCORD_TICKET_CATEGORY_ID
          ? []
          : [{ name: '⚠️ ملاحظة', value: 'DISCORD_TICKET_CATEGORY_ID غير مضبوط — القناة أُنشئت خارج أي تصنيف', inline: false }]),
        ...(staffRoleId
          ? []
          : [{ name: '⚠️ ملاحظة', value: 'DISCORD_STAFF_ROLE_ID غير مضبوط — لن يرى الفريق هذه التذكرة تلقائياً', inline: false }]),
      ],
    }).catch(() => {});
    return interaction.editReply(`تم فتح تذكرتك: <#${channel.id}>`);
  } finally {
    creating.delete(userId);
  }
}

// Paginates the full channel history (newest → oldest cursor). Returns at
// most `cap` of the NEWEST messages plus whether the cap was hit.
async function fetchAllMessages(channel, cap = MAX_TRANSCRIPT_MESSAGES) {
  const all = [];
  let before;
  while (all.length < cap) {
    const batch = await channel.messages.fetch({
      limit: Math.min(100, cap - all.length),
      ...(before ? { before } : {}),
    });
    if (batch.size === 0) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  // Cap hit with (possibly) more history remaining below the cursor
  const truncated = all.length >= cap;
  return { all, truncated };
}

// Full channel history → transcript entries (oldest first). Attachments are
// saved as URLs only — files are never downloaded. Shared by the manual and
// order-ticket close flows.
async function collectTranscriptMessages(channel) {
  const { all, truncated } = await fetchAllMessages(channel);
  const messages = all
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((m) => ({
      messageId: m.id,
      authorId: m.author?.id || '',
      authorTag: m.author?.tag || '',
      authorBot: !!m.author?.bot,
      content: String(m.content || '').slice(0, 4000),
      createdAt: m.createdAt,
      ...(m.attachments?.size
        ? { attachmentUrls: [...m.attachments.values()].map((a) => a.url).slice(0, 20) }
        : {}),
    }));
  return { messages, truncated };
}

const messageCountField = (savedCount, truncated) =>
  truncated ? `${savedCount}+ (حُفظ أحدث ${MAX_TRANSCRIPT_MESSAGES})` : String(savedCount);

async function handleCloseTicket(interaction) {
  const channel = interaction.channel;
  // The button only works inside a panel ticket — inert if copied elsewhere
  if (!interaction.inGuild() || !channel?.topic?.startsWith('lsp-')) {
    logSecurityEvent({
      event: 'محاولة استخدام زر إغلاق تذكرة في قناة خاطئة',
      discordId: interaction.user?.id,
      detail: `زر lsp:close ضُغط خارج قناة تذكرة لوحة (القناة: ${channel?.id || 'غير معروفة'})`,
    }).catch(() => {});
    return interaction.reply(ephemeral('هذا الزر يعمل داخل تذاكر اللوحة فقط'));
  }
  // Channels closed under the old rename-and-lock behavior stay untouched
  if (channel.name.startsWith('closed-') || channel.topic.startsWith('lsp-closed')) {
    return interaction.reply(ephemeral('هذه التذكرة مغلقة بالفعل'));
  }

  const ownerId = (channel.topic.match(/owner:(\d+)/) || [])[1] || '';
  const ticketType = (channel.topic.match(/type:(\w+)/) || [])[1] || '';
  const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;
  const isOwner = interaction.user.id === ownerId;
  const isStaff = !!staffRoleId && !!interaction.member?.roles?.cache?.has(staffRoleId);
  const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels);
  if (!isOwner && !isStaff && !canManage) {
    logSecurityEvent({
      event: 'محاولة إغلاق تذكرة من مستخدم غير مصرح له',
      discordId: interaction.user?.id,
      detail: `القناة <#${channel.id}> — ليس صاحب التذكرة ولا staff ولا يملك ManageChannels`,
    }).catch(() => {});
    return interaction.reply(ephemeral('فقط صاحب التذكرة أو فريق الإدارة يمكنه إغلاقها'));
  }

  if (closing.has(channel.id)) {
    return interaction.reply(ephemeral('جاري إغلاق هذه التذكرة بالفعل...'));
  }
  closing.add(channel.id);
  try {
    // Reply BEFORE deleting the channel — afterwards the interaction is gone
    await interaction.reply(ephemeral('جاري حفظ المحادثة وإغلاق التذكرة...'));

    let ownerTag = '';
    if (ownerId) {
      try {
        ownerTag = (await interaction.client.users.fetch(ownerId)).tag || '';
      } catch {
        ownerTag = ''; // owner left Discord — transcript still saves
      }
    }

    // Gate: transcript must be in MongoDB before the channel can be deleted.
    // Fetch + save failures both land here and leave the channel intact.
    let transcript;
    let truncated = false;
    let savedCount = 0;
    try {
      const collected = await collectTranscriptMessages(channel);
      truncated = collected.truncated;
      const messages = collected.messages;
      savedCount = messages.length;

      transcript = await ManualTicketTranscript.create({
        source: 'manual',
        guildId: interaction.guild.id,
        channelId: channel.id,
        channelName: channel.name,
        ownerId,
        ownerTag,
        ticketType,
        openedAt: channel.createdAt,
        closedAt: new Date(),
        closedById: interaction.user.id,
        closedByTag: interaction.user.tag || '',
        status: 'closed',
        messageCount: savedCount,
        messages,
      });
    } catch (err) {
      console.warn(`Transcript save failed for ${channel.name}:`, err.message);
      logTicketEvent({
        title: '⚠️ فشل حفظ سجل تذكرة — لم تُحذف القناة',
        color: COLORS.error,
        fields: [
          { name: 'القناة', value: `<#${channel.id}> (${channel.name})` },
          { name: 'أغلقها', value: `<@${interaction.user.id}> (${interaction.user.id})` },
        ],
      }).catch(() => {});
      logError({
        module: 'lib/ticketPanel.js',
        operation: 'save manual ticket transcript',
        err,
        ref: channel.name,
      }).catch(() => {});
      return interaction.followUp(
        ephemeral('تعذر حفظ المحادثة — لم تُحذف التذكرة، حاول مجدداً بعد قليل')
      );
    }

    // Tickets-log embed (best effort — never blocks the deletion)
    logTicketEvent({
      title: '🗄️ أُغلقت تذكرة يدوية',
      color: COLORS.warn,
      fields: [
        { name: 'النوع', value: `${TICKET_TYPES[ticketType]?.label || ticketType || '—'} (${TICKET_TYPE_KEYS[ticketType] || ticketType || '—'})` },
        { name: 'صاحب التذكرة', value: ownerId ? `<@${ownerId}> (${ownerId})` : '—' },
        { name: 'أغلقها', value: `<@${interaction.user.id}> (${interaction.user.id})` },
        { name: 'وقت الفتح', value: `<t:${Math.floor(channel.createdTimestamp / 1000)}:f>` },
        { name: 'عدد الرسائل', value: messageCountField(savedCount, truncated) },
        { name: 'القناة', value: `${channel.name} (${channel.id})` },
        { name: 'معرف السجل (Transcript)', value: String(transcript._id) },
      ],
    }).catch(() => {});

    // Transcript is safe — the channel can go. A delete failure keeps the
    // transcript and just reports the leftover channel.
    try {
      await channel.delete(`Ticket closed — transcript ${transcript._id}`);
    } catch (err) {
      console.warn(`Ticket channel delete failed for ${channel.name}:`, err.message);
      logTicketEvent({
        title: '⚠️ حُفظ السجل لكن تعذر حذف القناة',
        color: COLORS.error,
        fields: [
          { name: 'القناة', value: `<#${channel.id}> (${channel.name})` },
          { name: 'معرف السجل', value: String(transcript._id) },
          { name: 'الإجراء المطلوب', value: 'احذف القناة يدوياً' },
        ],
      }).catch(() => {});
      logError({
        module: 'lib/ticketPanel.js',
        operation: 'delete manual ticket channel',
        err,
        ref: channel.name,
      }).catch(() => {});
      try {
        await interaction.followUp(
          ephemeral('حُفظت المحادثة لكن تعذر حذف القناة — يمكن للإدارة حذفها يدوياً')
        );
      } catch {
        // interaction expired — the tickets log already carries the warning
      }
    }
  } finally {
    closing.delete(channel.id);
  }
}

// Transcript-then-delete core for a WEBSITE ORDER ticket channel, shared by
// the close button below and the inactivity sweeper (lib/ticketInactivity.js).
// Saves the transcript, stamps ticketClosedAt/ticketClosedBy (and
// ticketAutoClosedAt when autoClosed), logs, then deletes the channel — never
// before the save succeeds. Holds the per-channel `closing` lock itself.
// Returns { ok, busy, transcript, deleteFailed }.
export async function closeOrderTicketChannel(
  order,
  channel,
  // `closedByLabel` overrides how the closer is rendered in the logs — used
  // when the closer is not a Discord user (e.g. the admin panel cancelling
  // the order), where `<@closedById>` would render as a broken mention.
  { closedById, closedByTag = '', ownerId = '', ownerTag = '', autoClosed = false, closedByLabel = '' } = {}
) {
  if (closing.has(channel.id)) return { ok: false, busy: true };
  closing.add(channel.id);
  try {
    // Gate: transcript must be in MongoDB before the channel can be deleted
    let transcript;
    let truncated = false;
    let savedCount = 0;
    try {
      const collected = await collectTranscriptMessages(channel);
      truncated = collected.truncated;
      savedCount = collected.messages.length;

      transcript = await ManualTicketTranscript.create({
        source: 'order',
        orderId: order._id,
        orderNumber: order.orderNumber || '',
        serviceTitle: order.serviceSnapshot?.title || '',
        guildId: channel.guild?.id || '',
        channelId: channel.id,
        channelName: channel.name,
        ownerId,
        ownerTag,
        ticketType: 'order',
        openedAt: order.ticketCreatedAt || channel.createdAt,
        closedAt: new Date(),
        closedById,
        closedByTag,
        status: 'closed',
        messageCount: savedCount,
        messages: collected.messages,
      });
    } catch (err) {
      console.warn(`Order ticket transcript save failed for ${order.orderNumber}:`, err.message);
      logTicketEvent({
        title: '⚠️ فشل حفظ سجل تذكرة طلب — لم تُحذف القناة',
        color: COLORS.error,
        fields: [
          { name: 'الطلب', value: order.orderNumber || String(order._id) },
          { name: 'القناة', value: `<#${channel.id}> (${channel.name})` },
        ],
      }).catch(() => {});
      logError({
        module: 'lib/ticketPanel.js',
        operation: 'save order ticket transcript',
        err,
        ref: order.orderNumber,
      }).catch(() => {});
      return { ok: false };
    }

    // Audit stamp on the order — non-fatal, ticket channel id stays for audit
    try {
      order.ticketClosedAt = new Date();
      order.ticketClosedBy = closedById;
      if (autoClosed) order.ticketAutoClosedAt = order.ticketAutoClosedAt || new Date();
      await order.save({ validateModifiedOnly: true });
    } catch (err) {
      console.warn(`Order ticket-closed stamp failed for ${order.orderNumber}:`, err.message);
    }

    // Detailed embed → tickets-log; short lifecycle line → orders-log
    const closerLine =
      closedByLabel || (autoClosed ? 'تلقائيًا (خمول)' : `<@${closedById}> (${closedById})`);
    logTicketEvent({
      title: autoClosed ? '🗄️ أُغلقت تذكرة طلب تلقائياً (خمول)' : '🗄️ أُغلقت تذكرة طلب',
      color: COLORS.warn,
      fields: [
        { name: 'النوع', value: TICKET_TYPE_KEYS.website },
        { name: 'الطلب', value: order.orderNumber || String(order._id) },
        { name: 'الخدمة', value: order.serviceSnapshot?.title || '—' },
        { name: 'العميل', value: ownerId ? `<@${ownerId}> (${ownerId})` : '—' },
        { name: 'أغلقها', value: closerLine },
        { name: 'عدد الرسائل', value: messageCountField(savedCount, truncated) },
        { name: 'القناة', value: `${channel.name} (${channel.id})` },
        { name: 'معرف السجل (Transcript)', value: String(transcript._id) },
      ],
    }).catch(() => {});
    logOrderTicketLifecycle(
      order,
      autoClosed
        ? `🗄️ أُغلقت تذكرة الطلب تلقائياً لعدم رد العميل — السجل: ${transcript._id}`
        : `🗄️ أُغلقت تذكرة الطلب بواسطة ${closedByLabel || `<@${closedById}>`} — السجل: ${transcript._id}`
    ).catch(() => {});

    // Transcript is safe — the channel can go. A delete failure keeps the
    // transcript and just reports the leftover channel.
    let deleteFailed = false;
    try {
      await channel.delete(`Order ticket closed — transcript ${transcript._id}`);
    } catch (err) {
      deleteFailed = true;
      console.warn(`Order ticket channel delete failed for ${order.orderNumber}:`, err.message);
      logTicketEvent({
        title: '⚠️ حُفظ سجل تذكرة الطلب لكن تعذر حذف القناة',
        color: COLORS.error,
        fields: [
          { name: 'الطلب', value: order.orderNumber || String(order._id) },
          { name: 'القناة', value: `<#${channel.id}> (${channel.name})` },
          { name: 'معرف السجل', value: String(transcript._id) },
          { name: 'الإجراء المطلوب', value: 'احذف القناة يدوياً' },
        ],
      }).catch(() => {});
      logError({
        module: 'lib/ticketPanel.js',
        operation: 'delete order ticket channel',
        err,
        ref: order.orderNumber,
      }).catch(() => {});
    }
    return { ok: true, transcript, deleteFailed };
  } finally {
    closing.delete(channel.id);
  }
}

// Order-cancelled ticket closure (routes/admin.js status change → cancelled):
// same transcript-then-delete core, plus a farewell message so the customer
// learns WHY the channel vanished. Cancelled orders can't reopen a ticket
// (routes/orders.js reopen gate), so this closure is terminal by design.
// Fire-and-forget by contract: never throws, and a Discord outage never
// affects the cancellation itself — the order is already saved as cancelled
// before this runs.
export async function closeTicketForCancelledOrder(order, { closedByDiscordId = '' } = {}) {
  try {
    if (!order?.discordTicketChannelId || order.ticketClosedAt) return;
    if (!botReady()) return;
    const guild = await getGuild();
    if (!guild) return;

    // order.user may arrive populated (the admin route populates it) or as a
    // bare id — normalize instead of trusting the caller's shape
    const customer = await User.findById(order.user?._id || order.user).select('discordId locale');

    let channel = null;
    try {
      channel = await guild.channels.fetch(order.discordTicketChannelId);
    } catch {
      channel = null;
    }
    if (!channel) {
      // Channel already deleted by hand — just record the closure (self-heal,
      // same as the inactivity sweeper)
      await Order.updateOne(
        { _id: order._id },
        { $set: { ticketClosedAt: new Date(), ticketClosedBy: closedByDiscordId || 'admin-panel' } }
      ).catch(() => {});
      return;
    }

    // Farewell first, so it lands in the transcript too
    const locale = resolveLocale(customer?.locale);
    try {
      await channel.send({
        content: dt(locale, 'cancel.closed', { orderNumber: order.orderNumber }),
        allowedMentions: { parse: [] },
      });
    } catch {
      // Best effort — the order page still shows the cancellation
    }

    await closeOrderTicketChannel(order, channel, {
      closedById: closedByDiscordId || 'admin-panel',
      ownerId: customer?.discordId || '',
      // Without a Discord id a `<@admin-panel>` mention would render broken
      closedByLabel: closedByDiscordId ? '' : 'لوحة الإدارة (إلغاء الطلب)',
    });
  } catch (err) {
    logError({
      module: 'lib/ticketPanel.js',
      operation: 'close ticket for cancelled order',
      err,
      ref: order?.orderNumber,
    }).catch(() => {});
  }
}

// Close flow for WEBSITE ORDER tickets (button posted by orderTickets.js,
// customId lso:close:<orderId>). Same transcript-then-delete discipline as
// manual tickets; additionally records order info in the transcript and
// stamps ticketClosedAt/ticketClosedBy on the order. Payment status, role
// grants and the Stripe webhook are never touched here.
async function handleCloseOrderTicket(interaction, orderId) {
  const channel = interaction.channel;
  if (!interaction.inGuild() || !channel) return;
  if (!mongoose.isValidObjectId(orderId)) {
    logSecurityEvent({
      event: 'زر إغلاق تذكرة طلب بمعرّف غير صالح',
      discordId: interaction.user?.id,
      detail: `customId يحمل orderId غير صالح (القناة: ${channel.id})`,
    }).catch(() => {});
    return interaction.reply(ephemeral('معرّف الطلب غير صالح'));
  }

  const order = await Order.findById(orderId);
  // The button only works inside the ticket channel of its own order —
  // inert if the message/button is ever copied somewhere else
  if (!order || order.discordTicketChannelId !== channel.id) {
    logSecurityEvent({
      event: 'محاولة استخدام زر إغلاق تذكرة طلب في قناة خاطئة',
      discordId: interaction.user?.id,
      detail: `القناة ${channel.id} ليست قناة تذكرة الطلب المشار إليه`,
    }).catch(() => {});
    return interaction.reply(ephemeral('هذا الزر يعمل داخل تذكرة الطلب الخاصة به فقط'));
  }

  const customer = await User.findById(order.user).select('discordId');
  const ownerId = customer?.discordId || '';
  const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;
  const isOwner = !!ownerId && interaction.user.id === ownerId;
  const isStaff = !!staffRoleId && !!interaction.member?.roles?.cache?.has(staffRoleId);
  const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels);
  if (!isOwner && !isStaff && !canManage) {
    logSecurityEvent({
      event: 'محاولة إغلاق تذكرة طلب من مستخدم غير مصرح له',
      discordId: interaction.user?.id,
      detail: `الطلب ${order.orderNumber} — ليس صاحب الطلب ولا staff ولا يملك ManageChannels`,
    }).catch(() => {});
    return interaction.reply(ephemeral('فقط صاحب الطلب أو فريق الإدارة يمكنه إغلاق التذكرة'));
  }

  if (closing.has(channel.id)) {
    return interaction.reply(ephemeral('جاري إغلاق هذه التذكرة بالفعل...'));
  }
  // Reply BEFORE deleting the channel — afterwards the interaction is gone
  await interaction.reply(ephemeral('جاري حفظ المحادثة وإغلاق تذكرة الطلب...'));

  let ownerTag = '';
  if (ownerId) {
    try {
      ownerTag = (await interaction.client.users.fetch(ownerId)).tag || '';
    } catch {
      ownerTag = '';
    }
  }

  const result = await closeOrderTicketChannel(order, channel, {
    closedById: interaction.user.id,
    closedByTag: interaction.user.tag || '',
    ownerId,
    ownerTag,
  });
  if (result.busy) return;
  if (!result.ok) {
    return interaction.followUp(
      ephemeral('تعذر حفظ المحادثة — لم تُحذف التذكرة، حاول مجدداً بعد قليل')
    );
  }
  if (result.deleteFailed) {
    try {
      await interaction.followUp(
        ephemeral('حُفظت المحادثة لكن تعذر حذف القناة — يمكن للإدارة حذفها يدوياً')
      );
    } catch {
      // interaction expired — the tickets log already carries the warning
    }
  }
}

// ---------- inquiry flow: question → staff room, no instant ticket ----------
// The panel's ❓ button no longer opens a channel. It opens a modal; the
// question lands as an embed in the staff questions room
// (DISCORD_QUESTIONS_CHANNEL_ID) with two staff-only buttons — "تحويل إلى
// تذكرة" and "تمت الإجابة" (DM). State lives on the message itself: the
// customIds carry the asker + timestamp, so a bot restart never breaks the
// buttons, and disabling them IS the claim. If the questions room is not
// configured or unreachable, the button falls back to the classic instant
// inquiry ticket — it must never dead-end.

const INQUIRY_COOLDOWN_MS = 5 * 60 * 1000;
const QUESTION_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;
const inquiryLastAt = new Map(); // discordUserId → epoch ms of last question

const questionsChannelId = () => String(process.env.DISCORD_QUESTIONS_CHANNEL_ID || '').trim();

async function fetchQuestionsChannel(client) {
  const id = questionsChannelId();
  if (!id) return null;
  try {
    const channel = await client.channels.fetch(id);
    return channel?.isTextBased() ? channel : null;
  } catch {
    return null;
  }
}

function isStaffInteraction(interaction) {
  const staffRoleId = process.env.DISCORD_STAFF_ROLE_ID;
  const isStaff = !!staffRoleId && !!interaction.member?.roles?.cache?.has(staffRoleId);
  const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels);
  return isStaff || canManage;
}

// A question is handled once its buttons are disabled — that edit is the claim
const questionAlreadyHandled = (message) =>
  !!message.components?.length &&
  message.components.every((row) => row.components.every((c) => c.disabled));

const disabledComponents = (message) =>
  message.components.map((row) =>
    new ActionRowBuilder().addComponents(
      row.components.map((c) => ButtonBuilder.from(c).setDisabled(true))
    )
  );

function handleInquiryButton(interaction) {
  // Cooldown up front, so the member isn't sent into a modal that will be
  // rejected on submit anyway
  const last = inquiryLastAt.get(interaction.user.id) || 0;
  if (Date.now() - last < INQUIRY_COOLDOWN_MS) {
    return interaction.reply(
      ephemeral('أرسلت سؤالاً قبل قليل — انتظر بضع دقائق قبل إرسال سؤال جديد')
    );
  }
  const modal = new ModalBuilder()
    .setCustomId('lsp:inqmodal')
    .setTitle('سؤال قبل الشراء')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('question')
          .setLabel('سؤالك')
          .setPlaceholder('اكتب سؤالك باختصار وسيرد عليك الفريق')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000)
      )
    );
  return interaction.showModal(modal);
}

async function handleInquiryModalSubmit(interaction) {
  const question = String(interaction.fields.getTextInputValue('question') || '').trim();
  if (!question) return interaction.reply(ephemeral('اكتب سؤالك أولاً'));

  const last = inquiryLastAt.get(interaction.user.id) || 0;
  if (Date.now() - last < INQUIRY_COOLDOWN_MS) {
    return interaction.reply(
      ephemeral('أرسلت سؤالاً قبل قليل — انتظر بضع دقائق قبل إرسال سؤال جديد')
    );
  }

  const channel = await fetchQuestionsChannel(interaction.client);
  if (!channel) {
    // Questions room missing/unreachable → classic inquiry ticket instead
    return handleOpenTicket(interaction, 'inquiry', { seedText: question });
  }

  const askedAt = Date.now();
  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setTitle('❓ سؤال قبل الشراء')
    .setDescription(question)
    .addFields({ name: 'العضو', value: `<@${interaction.user.id}> (${interaction.user.id})` })
    .setTimestamp(new Date(askedAt));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`lsq:convert:${interaction.user.id}:${askedAt}`)
      .setLabel('تحويل إلى تذكرة')
      .setEmoji('🎫')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`lsq:answered:${interaction.user.id}:${askedAt}`)
      .setLabel('تمت الإجابة')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success)
  );
  await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
  inquiryLastAt.set(interaction.user.id, askedAt);

  logTicketEvent({
    title: '❓ وصل سؤال قبل الشراء إلى روم الأسئلة',
    color: COLORS.info,
    fields: [
      { name: 'العضو', value: `<@${interaction.user.id}> (${interaction.user.id})` },
      { name: 'الروم', value: `<#${channel.id}>` },
    ],
  }).catch(() => {});

  const faq = String(process.env.FAQ_URL || '').trim();
  return interaction.reply(
    ephemeral(
      faq
        ? `وصل سؤالك ✔ سيرد عليك الفريق في الخاص أو عبر تذكرة. قد تجد إجابة أسرع في الأسئلة الشائعة: ${faq}`
        : 'وصل سؤالك ✔ سيرد عليك الفريق في الخاص أو عبر تذكرة قريباً — لا يلزم البقاء متصلاً.'
    )
  );
}

// Shared guards for both question buttons. Returns null when the press must
// stop (already replied), or the parsed context to act on.
async function guardQuestionAction(interaction, askedAtEpoch) {
  if (!isStaffInteraction(interaction)) {
    logSecurityEvent({
      event: 'محاولة استخدام أزرار روم الأسئلة من غير الفريق',
      discordId: interaction.user?.id,
      detail: `القناة <#${interaction.channel?.id}> — ليس staff ولا يملك ManageChannels`,
    }).catch(() => {});
    await interaction.reply(ephemeral('هذه الأزرار لفريق الإدارة فقط'));
    return null;
  }
  if (questionAlreadyHandled(interaction.message)) {
    await interaction.reply(ephemeral('عولج هذا السؤال بالفعل'));
    return null;
  }
  if (Date.now() - Number(askedAtEpoch) > QUESTION_EXPIRY_MS) {
    await interaction.update({ components: disabledComponents(interaction.message) });
    await interaction.followUp(ephemeral('انتهت صلاحية هذا السؤال (أقدم من 14 يوماً) — عُطّلت أزراره'));
    return null;
  }
  return { question: interaction.message.embeds?.[0]?.description || '' };
}

async function handleQuestionConvert(interaction, targetUserId, askedAtEpoch) {
  const ctx = await guardQuestionAction(interaction, askedAtEpoch);
  if (!ctx) return;

  // The claim: the FIRST response disables the buttons, so a second staff
  // member pressing at the same moment finds them dead
  const originalComponents = interaction.message.components;
  await interaction.update({ components: disabledComponents(interaction.message) });
  const message = interaction.message;

  try {
    const guild = interaction.guild;
    const user = await interaction.client.users.fetch(targetUserId);
    const existing = await findOpenTicket(guild, targetUserId);
    const channel =
      existing ||
      (await createPanelTicketChannel(guild, interaction.client.user, user, 'inquiry', {
        seedText: ctx.question,
      }));
    if (existing) {
      await existing
        .send({
          content: `**سؤال حُوّل من روم الأسئلة:**\n>>> ${String(ctx.question).slice(0, 1500)}`,
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
    }

    await message
      .edit({
        embeds: [
          EmbedBuilder.from(message.embeds[0]).setColor(COLORS.info).setFields(
            ...(message.embeds[0].fields || []),
            {
              name: 'الحالة',
              value: `🎫 حُوّل إلى تذكرة <#${channel.id}> بواسطة <@${interaction.user.id}>`,
            }
          ),
        ],
        components: disabledComponents(message),
      })
      .catch(() => {});

    logTicketEvent({
      title: '🎫 حُوّل سؤال إلى تذكرة',
      color: COLORS.success,
      fields: [
        { name: 'العضو', value: `<@${targetUserId}> (${targetUserId})` },
        { name: 'بواسطة', value: `<@${interaction.user.id}> (${interaction.user.id})` },
        { name: 'التذكرة', value: `<#${channel.id}>` },
      ],
    }).catch(() => {});
    await interaction.followUp(ephemeral(`فُتحت التذكرة: <#${channel.id}>`));
  } catch (err) {
    // Release the claim so another attempt can convert
    await message.edit({ components: originalComponents }).catch(() => {});
    console.warn('Question convert failed:', err.message);
    logError({
      module: 'lib/ticketPanel.js',
      operation: 'convert question to ticket',
      err,
    }).catch(() => {});
    await interaction
      .followUp(ephemeral('تعذر تحويل السؤال إلى تذكرة — حاول مجدداً'))
      .catch(() => {});
  }
}

function handleQuestionAnsweredButton(interaction, targetUserId, askedAtEpoch) {
  // showModal must be the FIRST response, so the claim happens on submit —
  // the guard runs again there against the (possibly now-disabled) message.
  return guardQuestionAction(interaction, askedAtEpoch).then((ctx) => {
    if (!ctx) return undefined;
    const modal = new ModalBuilder()
      .setCustomId(`lsq:ansmodal:${targetUserId}:${askedAtEpoch}:${interaction.message.id}`)
      .setTitle('إجابة السؤال')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('answer')
            .setLabel('الإجابة — ستُرسل للعضو في الخاص')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(1500)
        )
      );
    return interaction.showModal(modal);
  });
}

async function handleAnswerModalSubmit(interaction, targetUserId, askedAtEpoch, messageId) {
  const answer = String(interaction.fields.getTextInputValue('answer') || '').trim();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const channel = await fetchQuestionsChannel(interaction.client);
  const message = channel ? await channel.messages.fetch(messageId).catch(() => null) : null;
  if (message && questionAlreadyHandled(message)) {
    return interaction.editReply('عولج هذا السؤال بالفعل');
  }
  const question = message?.embeds?.[0]?.description || '';

  // The member's saved site language decides the DM language ('ar' default)
  const dbUser = await User.findOne({ discordId: targetUserId }).select('locale');
  let dmOk = true;
  try {
    const target = await interaction.client.users.fetch(targetUserId);
    await target.send(
      dt(resolveLocale(dbUser?.locale), 'inquiry.answerDm', {
        question: String(question).slice(0, 800),
        answer,
      })
    );
  } catch {
    dmOk = false; // closed DMs / left Discord
  }

  if (message) {
    await message
      .edit({
        embeds: [
          EmbedBuilder.from(message.embeds[0]).setColor(COLORS.success).setFields(
            ...(message.embeds[0].fields || []),
            {
              name: 'الحالة',
              value: dmOk
                ? `✅ أُجيب في الخاص بواسطة <@${interaction.user.id}>`
                : `⚠️ أجاب <@${interaction.user.id}> — تعذر إرسال الخاص (مغلق أو غادر)`,
            }
          ),
        ],
        components: disabledComponents(message),
      })
      .catch(() => {});
  }

  logTicketEvent({
    title: dmOk ? '✅ أُجيب سؤال قبل الشراء في الخاص' : '⚠️ أُجيب سؤال لكن تعذر إرسال الخاص',
    color: dmOk ? COLORS.success : COLORS.warn,
    fields: [
      { name: 'العضو', value: `<@${targetUserId}> (${targetUserId})` },
      { name: 'أجاب', value: `<@${interaction.user.id}> (${interaction.user.id})` },
    ],
  }).catch(() => {});

  return interaction.editReply(
    dmOk
      ? 'أُرسلت الإجابة للعضو في الخاص ✔'
      : 'تعذر إرسال الرسالة الخاصة — العضو مغلق الخاص أو غادر ديسكورد. حوّل السؤال إلى تذكرة إذا لزم.'
  );
}

// Single router for all panel interactions. Fully fail-safe: any error is
// logged (message only, never tokens) and answered ephemerally.
export function handleTicketInteractions(client) {
  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand() && interaction.commandName === 'setup-tickets') {
        return await handleSetupCommand(interaction);
      }
      if (interaction.isButton()) {
        if (interaction.customId === 'lsp:open:inquiry') {
          // Inquiry no longer opens an instant channel — modal → staff room
          return await handleInquiryButton(interaction);
        }
        if (interaction.customId.startsWith('lsp:open:')) {
          return await handleOpenTicket(interaction, interaction.customId.split(':')[2]);
        }
        if (interaction.customId === 'lsp:close') {
          return await handleCloseTicket(interaction);
        }
        // Website order tickets (button posted by orderTickets.js)
        if (interaction.customId.startsWith('lso:close:')) {
          return await handleCloseOrderTicket(
            interaction,
            interaction.customId.slice('lso:close:'.length)
          );
        }
        // Staff actions on questions-room messages (lsq: namespace)
        if (interaction.customId.startsWith('lsq:convert:')) {
          const [, , targetUserId, askedAt] = interaction.customId.split(':');
          return await handleQuestionConvert(interaction, targetUserId, askedAt);
        }
        if (interaction.customId.startsWith('lsq:answered:')) {
          const [, , targetUserId, askedAt] = interaction.customId.split(':');
          return await handleQuestionAnsweredButton(interaction, targetUserId, askedAt);
        }
        // Any other button is not ours — ignore silently
      }
      if (interaction.isModalSubmit()) {
        if (interaction.customId === 'lsp:inqmodal') {
          return await handleInquiryModalSubmit(interaction);
        }
        if (interaction.customId.startsWith('lsq:ansmodal:')) {
          const [, , targetUserId, askedAt, messageId] = interaction.customId.split(':');
          return await handleAnswerModalSubmit(interaction, targetUserId, askedAt, messageId);
        }
      }
    } catch (err) {
      console.warn('Ticket panel interaction failed:', err.message);
      logError({
        module: 'lib/ticketPanel.js',
        operation: `interaction ${interaction?.customId || interaction?.commandName || 'unknown'}`,
        err,
      }).catch(() => {});
      try {
        const payload = ephemeral('حدث خطأ — حاول مجدداً لاحقاً');
        if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
        else await interaction.reply(payload);
      } catch {
        // interaction already expired — nothing more to do
      }
    }
  });
}
