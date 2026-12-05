// Tracks WHO wrote last in order-ticket channels, feeding the inactivity
// sweeper (lib/ticketInactivity.js). Listens to messageCreate under the
// unprivileged GuildMessages intent: author/channel/timestamp are visible,
// message CONTENT is not (that would need the privileged MessageContent
// intent) — and content is exactly what this module does not need.
//
// Fire-safe by design: a failure here loses one timestamp update, never a
// message or an order.

import Order from '../models/Order.js';
import User from '../models/User.js';

// channelId → { orderId, customerDiscordId } | null (negative hit: not a
// ticket channel). Small LRU so a busy guild doesn't hit MongoDB on every
// message; entries for deleted/closed channels age out naturally.
const CACHE_MAX = 1000;
const channelCache = new Map();

const cacheGet = (key) => {
  if (!channelCache.has(key)) return undefined;
  const value = channelCache.get(key);
  // Refresh recency (Map iterates in insertion order)
  channelCache.delete(key);
  channelCache.set(key, value);
  return value;
};

const cacheSet = (key, value) => {
  channelCache.delete(key);
  channelCache.set(key, value);
  if (channelCache.size > CACHE_MAX) {
    channelCache.delete(channelCache.keys().next().value);
  }
};

// Exposed for the reopen flow: a recreated channel gets a new id, but a
// re-used one must not serve a stale mapping.
export const invalidateTicketActivityCache = (channelId) => channelCache.delete(channelId);

async function resolveTicketChannel(channelId) {
  const cached = cacheGet(channelId);
  if (cached !== undefined) return cached;

  const order = await Order.findOne({ discordTicketChannelId: channelId })
    .select('_id user')
    .lean();
  if (!order) {
    cacheSet(channelId, null);
    return null;
  }
  const user = await User.findById(order.user).select('discordId').lean();
  const entry = { orderId: order._id, customerDiscordId: user?.discordId || '' };
  cacheSet(channelId, entry);
  return entry;
}

export function registerTicketActivity(client) {
  client.on('messageCreate', async (message) => {
    try {
      if (!message.guildId || message.author?.bot) return;
      // Cheap pre-filter: only channels under the ticket category can be
      // ticket channels. Without the env var every guild message falls
      // through to the (cached, indexed) DB lookup — correct, just slower.
      const categoryId = String(process.env.DISCORD_TICKET_CATEGORY_ID || '').trim();
      if (categoryId && message.channel?.parentId !== categoryId) return;

      const ticket = await resolveTicketChannel(message.channelId);
      if (!ticket) return;

      const now = new Date();
      if (ticket.customerDiscordId && message.author.id === ticket.customerDiscordId) {
        // The customer replied: stamp it and clear any reminder stage. The
        // sweeper additionally orders the two timestamps, so the counter only
        // restarts after a NEWER staff reply — resetting the stage alone
        // would not be enough.
        await Order.updateOne(
          { _id: ticket.orderId },
          { $set: { ticketLastCustomerMessageAt: now, ticketReminderStage: 0 } }
        );
      } else {
        // Anyone else who can see a private ticket channel is staff
        await Order.updateOne(
          { _id: ticket.orderId },
          { $set: { ticketLastStaffMessageAt: now } }
        );
      }
    } catch (err) {
      console.warn('Ticket activity tracking failed:', err.message);
    }
  });
}
