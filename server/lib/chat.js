import Conversation from '../models/Conversation.js';
import ChatMessage from '../models/ChatMessage.js';
import { orderItemsLabel } from './orderItems.js';
import { COLORS, logTicketEvent, logError } from './discordLog.js';

// In-site chat between customers and staff — the communication path for
// customers without Discord (order coordination + delivery) and a general
// support channel for everyone. Same discipline as the Discord ticket code:
// everything called from the order flow fails safe.

export const MESSAGE_MAX_LEN = 2000;
const PREVIEW_LEN = 120;
const ADMIN_NOTIFY_COOLDOWN_MS = 15 * 60 * 1000;

const cut = (text, max) => {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const clientHome = () =>
  (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');

// Pure decision, exported for tests: ping the tickets log only when the admins
// have not already been pinged about unread messages in this conversation —
// notified-then-read re-arms immediately; otherwise re-ping after a cooldown.
export function shouldNotifyAdmins(conv, now = Date.now()) {
  if (!conv?.adminNotifiedAt) return true;
  const notifiedAt = new Date(conv.adminNotifiedAt).getTime();
  if (conv.adminLastReadAt && notifiedAt <= new Date(conv.adminLastReadAt).getTime()) return true;
  return now - notifiedAt >= ADMIN_NOTIFY_COOLDOWN_MS;
}

// Normalizes + validates a message body. Returns '' when unusable.
export function cleanMessageBody(body) {
  const s = String(body ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!s) return '';
  return s.slice(0, MESSAGE_MAX_LEN);
}

// Appends a message and updates the conversation's denormalized list fields.
// Assumes the caller already validated ownership/closed-state/body.
export async function postMessage(
  conv,
  { authorType, authorUserId, authorAdminId, authorName, body, systemCode = '', systemParams = null }
) {
  const message = await ChatMessage.create({
    conversation: conv._id,
    authorType,
    authorUserId: authorUserId || null,
    authorAdminId: authorAdminId || null,
    authorName: authorName || '',
    body,
    systemCode,
    systemParams,
  });
  await Conversation.updateOne(
    { _id: conv._id },
    {
      $set: {
        lastMessageAt: message.createdAt,
        lastMessagePreview: cut(body, PREVIEW_LEN),
        lastMessageBy: authorType,
      },
    }
  );
  return message;
}

// Opens (or reuses) the customer's open support conversation.
export async function getOrCreateSupportConversation(userId, subject = '') {
  const existing = await Conversation.findOne({ user: userId, type: 'support', status: 'open' });
  if (existing) return { conversation: existing, created: false };
  const conversation = await Conversation.create({
    user: userId,
    type: 'support',
    subject: cut(subject, 120) || 'محادثة دعم',
    status: 'open',
    lastMessageAt: new Date(),
  });
  return { conversation, created: true };
}

// Opens the order conversation for an order that got NO Discord ticket.
// Seeds a system message mirroring what the ticket embed would have said.
// Fails safe (returns null) — an order must survive any chat problem.
export async function createOrderConversation(order, user) {
  try {
    const label = orderItemsLabel(order) || order.serviceSnapshot?.title || 'طلبك';
    const conversation = await Conversation.create({
      user: order.user,
      type: 'order',
      order: order._id,
      orderNumber: order.orderNumber,
      subject: cut(label, 120),
      status: 'open',
      lastMessageAt: new Date(),
    });
    const amountLine = order.amount ? ` بقيمة ${order.amount} ${order.currency}` : '';
    await postMessage(conversation, {
      authorType: 'system',
      authorName: 'النظام',
      body:
        `استلمنا طلبك ${order.orderNumber} — ${cut(label, 200)}${amountLine}.\n` +
        'سيتواصل معك فريقنا هنا لتنسيق التفاصيل والتسليم. اكتب رسالتك في أي وقت.',
      systemCode: 'order_received',
      systemParams: {
        orderNumber: order.orderNumber,
        label: cut(label, 200),
        amount: order.amount || 0,
        currency: order.currency || '',
      },
    });
    return conversation;
  } catch (err) {
    // Duplicate order conversation (unique sparse index) → reuse the original
    if (err?.code === 11000) {
      return Conversation.findOne({ order: order._id }).catch(() => null);
    }
    console.warn(`Chat conversation creation failed for ${order.orderNumber}:`, err.message);
    logError({
      module: 'lib/chat.js',
      operation: 'create order conversation',
      err,
      ref: order.orderNumber,
    }).catch(() => {});
    return null;
  }
}

// System line into an existing conversation (paid confirmations etc.).
export async function postSystemMessage(conversationId, body, { systemCode = '', systemParams = null } = {}) {
  const conv = await Conversation.findById(conversationId);
  if (!conv) return false;
  await postMessage(conv, { authorType: 'system', authorName: 'النظام', body, systemCode, systemParams });
  return true;
}

// Discord-side heads-up for staff (they live in Discord): throttled per
// conversation, fire-safe, never blocks the customer's request.
export async function notifyAdminsOfCustomerMessage(conv, customerName, body) {
  try {
    if (!shouldNotifyAdmins(conv)) return false;
    await Conversation.updateOne({ _id: conv._id }, { $set: { adminNotifiedAt: new Date() } });
    await logTicketEvent({
      title: '💬 رسالة جديدة في محادثة الموقع',
      color: COLORS.info,
      fields: [
        {
          name: 'المحادثة',
          value:
            conv.type === 'order'
              ? `طلب ${conv.orderNumber || ''} — ${cut(conv.subject, 100)}`
              : `دعم — ${cut(conv.subject, 100)}`,
        },
        { name: 'العميل', value: cut(customerName, 100) || '—' },
        { name: 'الرسالة', value: cut(body, 300) || '—' },
        { name: 'الرد من اللوحة', value: `${clientHome()}/admin/chat?c=${conv._id}` },
      ],
    });
    return true;
  } catch (err) {
    console.warn('Chat admin notification failed:', err.message);
    return false;
  }
}

// Folded into the abuse limits alongside Discord tickets — an in-site
// conversation occupies the same "open ticket" slot.
export function countOpenConversations(userId) {
  return Conversation.countDocuments({ user: userId, status: 'open' });
}
