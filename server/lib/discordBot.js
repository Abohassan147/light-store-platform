import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import mongoose from 'mongoose';
import { Client, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import { registerTicketCommands, handleTicketInteractions } from './ticketPanel.js';
import { registerTicketActivity } from './ticketActivity.js';

// The bot is optional, same pattern as lib/stripe.js: without DISCORD_BOT_TOKEN
// and DISCORD_GUILD_ID every bot feature no-ops and the site behaves exactly as
// before (static ticket URL from site settings, webhook notifications).
// Both intents are UNPRIVILEGED: Guilds for channels/interactions, and
// GuildMessages so the inactivity tracker (lib/ticketActivity.js) sees WHO
// wrote WHEN in ticket channels. Message CONTENT stays invisible — that would
// need the privileged MessageContent intent, which we deliberately don't ask
// for. Single-member lookups and role grants are REST calls.
export const botEnabled = !!(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_GUILD_ID);

export const client = botEnabled
  ? new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] })
  : null;

let ready = false;

function appVersion() {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    return JSON.parse(readFileSync(pkgPath, 'utf8')).version || 'unknown';
  } catch {
    return 'unknown';
  }
}

// Env role vars checked at startup. The "managed" ones must sit BELOW the
// bot's highest role (the bot grants/removes them); staff/admin/manager are
// existence-checked only — the bot never assigns them.
const STARTUP_ROLE_VARS = [
  { env: 'DISCORD_ADMIN_ROLE_ID', label: 'Admin', managed: false },
  { env: 'DISCORD_MANAGER_ROLE_ID', label: 'Manager', managed: false },
  { env: 'DISCORD_STAFF_ROLE_ID', label: 'Staff', managed: false },
  { env: 'DISCORD_PENDING_ORDER_ROLE_ID', label: 'Pending Order', managed: true },
  { env: 'DISCORD_CUSTOMER_ROLE_ID', label: 'Customer', managed: true },
  { env: 'DISCORD_PAID_CUSTOMER_ROLE_ID', label: 'Paid Customer', managed: true },
  { env: 'DISCORD_REGULAR_CUSTOMER_ROLE_ID', label: 'Regular Customer', managed: true },
  { env: 'DISCORD_PREMIUM_CUSTOMER_ROLE_ID', label: 'Premium Customer', managed: true },
  { env: 'DISCORD_VIP_CUSTOMER_ROLE_ID', label: 'VIP Customer', managed: true },
];

// Startup role/permission audit → lines for the system-log report.
// Statuses only (Ready / Missing / Missing Permissions / Role hierarchy
// problem) — never tokens, never secrets.
async function checkRolesReport(guild) {
  const lines = [];
  const me = guild.members.me;
  const botTop = me?.roles?.highest?.position ?? -1;

  lines.push(
    `${me?.permissions?.has(PermissionFlagsBits.ManageRoles) ? '✅' : '⚠️'} صلاحية Manage Roles: ${me?.permissions?.has(PermissionFlagsBits.ManageRoles) ? 'Ready' : 'Missing Permissions'}`
  );
  lines.push(
    `${me?.permissions?.has(PermissionFlagsBits.ManageChannels) ? '✅' : '⚠️'} صلاحية Manage Channels: ${me?.permissions?.has(PermissionFlagsBits.ManageChannels) ? 'Ready' : 'Missing Permissions'}`
  );

  const checkRole = (label, roleId, managed) => {
    if (!roleId) return `⚠️ ${label}: Missing (المتغير غير مضبوط)`;
    const role = guild.roles.cache.get(roleId);
    if (!role) return `⚠️ ${label}: Missing (الرتبة غير موجودة في السيرفر)`;
    if (managed && role.position >= botTop) {
      return `🚨 ${label}: Role hierarchy problem (رتبة البوت يجب أن تكون أعلى)`;
    }
    return `✅ ${label}: Ready`;
  };

  for (const { env, label, managed } of STARTUP_ROLE_VARS) {
    lines.push(checkRole(label, String(process.env[env] || '').trim(), managed));
  }

  // Service roles from MongoDB — all must be grantable by the bot
  try {
    const serviceRoleIds = (await mongoose.connection.db
      .collection('services')
      .distinct('discordRoleId')).filter(Boolean);
    for (const roleId of serviceRoleIds) {
      lines.push(checkRole(`رتبة خدمة ${roleId}`, roleId, true));
    }
    if (!serviceRoleIds.length) lines.push('ℹ️ لا رتب خدمات مضبوطة في قاعدة البيانات');
  } catch {
    lines.push('⚠️ تعذر فحص رتب الخدمات من قاعدة البيانات');
  }

  // Ticket category
  const categoryId = String(process.env.DISCORD_TICKET_CATEGORY_ID || '').trim();
  if (!categoryId) {
    lines.push('⚠️ DISCORD_TICKET_CATEGORY_ID: Missing (التذاكر ستُنشأ خارج أي تصنيف)');
  } else {
    const category = await guild.channels.fetch(categoryId).catch(() => null);
    lines.push(category ? '✅ Ticket Category: Ready' : '⚠️ Ticket Category: Missing (المعرف لا يطابق تصنيفاً)');
  }

  // Staff questions room (inquiry flow) — optional: without it the inquiry
  // button falls back to opening a classic ticket
  const questionsId = String(process.env.DISCORD_QUESTIONS_CHANNEL_ID || '').trim();
  if (!questionsId) {
    lines.push('ℹ️ DISCORD_QUESTIONS_CHANNEL_ID: غير مضبوط — زر الاستفسار سيفتح تذكرة مباشرة');
  } else {
    const questions = await guild.channels.fetch(questionsId).catch(() => null);
    lines.push(
      questions?.isTextBased()
        ? '✅ Questions Channel: Ready'
        : '⚠️ Questions Channel: Missing (المعرف لا يطابق قناة نصية) — زر الاستفسار سيفتح تذكرة مباشرة'
    );
  }

  return lines;
}

// PM2 sets NODE_APP_INSTANCE in cluster mode. A second instance means a
// SECOND gateway connection: every log message is posted twice, and the
// in-process duplicate guards (ticket creation/close locks) only see their own
// worker, so one button click can open two ticket channels. The app is meant
// to run as a single process (`exec_mode: fork`, `instances: 1`). We cannot
// safely disable the bot on the extra workers — orders handled there would
// silently lose their ticket — so this is reported as loudly as possible.
export function clusterInstanceId(env = process.env) {
  const raw = env.NODE_APP_INSTANCE ?? env.pm_id;
  return raw === undefined || raw === '' ? null : String(raw);
}

export function startBot() {
  if (!botEnabled) {
    console.log('Discord bot disabled — DISCORD_BOT_TOKEN / DISCORD_GUILD_ID not set');
    return;
  }
  const instanceId = clusterInstanceId();
  if (instanceId !== null && instanceId !== '0') {
    console.warn(
      `Discord bot starting on process instance ${instanceId} — a second instance duplicates EVERY log message and can open duplicate tickets. Run the API with instances: 1 / exec_mode: fork.`
    );
  }
  client.once('clientReady', async () => {
    ready = true;
    console.log(`Discord bot ready as ${client.user.tag}`);
    const commandsOk = await registerTicketCommands(client); // guild-scoped; never throws
    // Startup probe + system-log report. Dynamic import breaks the module
    // cycle with discordLog.js.
    try {
      const { checkLogChannels, logSystemEvent, LOG_CHANNEL_ENV, findDuplicateLogChannels } =
        await import('./discordLog.js');
      const channelResults = await checkLogChannels();
      const missingEnv = Object.values(LOG_CHANNEL_ENV).filter((name) => !process.env[name]);
      // Two kinds sharing one channel makes every dual-logged event (order
      // status, price approval, refunds, ticket close) appear twice in that
      // room. Impossible to spot from inside Discord — reported here.
      const duplicateChannels = findDuplicateLogChannels();
      for (const dup of duplicateChannels) {
        console.warn(
          `Discord log channels: ${dup.kinds.join(' + ')} all point at the same channel — events will appear twice`
        );
      }
      const mongoState =
        ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] ||
        'unknown';
      // Roles + permissions + hierarchy audit
      let roleLines = [];
      try {
        const guild = await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
        roleLines = await checkRolesReport(guild);
        for (const line of roleLines) console.log('Discord role check:', line);
      } catch (err) {
        roleLines = [`⚠️ تعذر فحص الرتب: ${err.message}`];
      }
      await logSystemEvent({
        title: 'تشغيل البوت — LIGHT STORE',
        ok: true,
        lines: [
          `**البوت:** ${client.user.tag}`,
          `**إصدار التطبيق:** ${appVersion()}`,
          `**MongoDB:** ${mongoState}`,
          ...(instanceId !== null
            ? [
                `${instanceId === '0' ? 'ℹ️' : '🚨'} **نسخة العملية:** ${instanceId}${
                  instanceId === '0'
                    ? ''
                    : ' — أكثر من نسخة شغّالة: كل رسالة لوج ستتكرر. شغّل الـ API بـ instances: 1 / exec_mode: fork'
                }`,
              ]
            : []),
          `**أوامر Slash:** ${commandsOk ? 'سُجّلت بنجاح (/setup-tickets)' : 'فشل التسجيل — راجع سجل الأخطاء'}`,
          '',
          '**قنوات السجلات:**',
          ...channelResults.map((r) => `${r.ok ? '✅' : '⚠️'} ${r.kind}: ${r.ok ? 'Ready' : r.reason}`),
          ...(duplicateChannels.length
            ? [
                '',
                '🚨 **قنوات مكررة — كل حدث مزدوج التسجيل سيظهر مرتين بنفس الروم:**',
                ...duplicateChannels.map(
                  (d) => `• ${d.kinds.map((k) => LOG_CHANNEL_ENV[k]).join(' + ')} → <#${d.channelId}>`
                ),
              ]
            : []),
          '',
          '**الرتب والصلاحيات:**',
          ...roleLines,
          ...(missingEnv.length
            ? ['', '**متغيرات بيئة غير مضبوطة (الاسم فقط):**', ...missingEnv.map((n) => `• ${n}`)]
            : []),
        ],
      });
    } catch (err) {
      console.warn('Discord startup report failed:', err.message);
    }
  });
  handleTicketInteractions(client);
  registerTicketActivity(client);
  client.on('error', (err) => {
    console.error('Discord bot error:', err.message);
    // Technical Discord API failures belong in the errors log (best effort —
    // if the gateway is down the send fails safe inside sendLog)
    import('./discordLog.js')
      .then(({ logError }) => logError({ module: 'lib/discordBot.js', operation: 'client error', err }))
      .catch(() => {});
  });
  // A gateway session resume after a blip is routine housekeeping, not an
  // incident: discord.js resumes several times a day on a healthy connection
  // and every one of them used to post to the system log. Only an outage the
  // team could actually have noticed is worth a message.
  const RESUME_LOG_MIN_MS = 60 * 1000;
  let disconnectedAt = 0;
  client.on('shardDisconnect', (_event, shardId) => {
    disconnectedAt = Date.now();
    console.warn(`Discord bot disconnected (shard ${shardId}) — discord.js will auto-reconnect`);
  });
  client.on('shardReconnecting', (shardId) => {
    console.warn(`Discord bot reconnecting (shard ${shardId})…`);
  });
  client.on('shardResume', (shardId) => {
    const downMs = disconnectedAt ? Date.now() - disconnectedAt : 0;
    disconnectedAt = 0;
    console.log(`Discord bot connection resumed (shard ${shardId}) after ${downMs}ms`);
    if (downMs < RESUME_LOG_MIN_MS) return;
    import('./discordLog.js')
      .then(({ logSystemEvent }) =>
        logSystemEvent({
          title: 'أعيد اتصال البوت بعد انقطاع',
          ok: true,
          lines: [`Shard: ${shardId}`, `مدة الانقطاع: ${Math.round(downMs / 1000)} ثانية`],
        })
      )
      .catch(() => {});
  });
  client.on('invalidated', () => {
    ready = false;
    console.error('Discord session invalidated — bot is offline until the server restarts');
  });
  // Login failure (bad token, network) must never take the API down
  client.login(process.env.DISCORD_BOT_TOKEN).catch((err) => {
    console.error('Discord bot login failed:', err.message);
  });
}

export function botReady() {
  return botEnabled && ready;
}

export async function getGuild() {
  if (!botReady()) return null;
  try {
    return await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
  } catch (err) {
    console.warn('Discord guild fetch failed:', err.message);
    return null;
  }
}
