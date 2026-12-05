import { Router } from 'express';
import mongoose from 'mongoose';
import Conversation from '../models/Conversation.js';
import ChatMessage from '../models/ChatMessage.js';
import User from '../models/User.js';
import { requireUser, requireTicketStaff } from '../middleware/auth.js';
import { resolveAbuseLimits, countOpenTicketSlots } from '../lib/abuseLimits.js';
import {
  cleanMessageBody,
  postMessage,
  getOrCreateSupportConversation,
  notifyAdminsOfCustomerMessage,
} from '../lib/chat.js';
import { COLORS, logTicketEvent } from '../lib/discordLog.js';

const router = Router();

const PAGE_LIMIT = 50;

const badId = (id) => !mongoose.isValidObjectId(id);

// Unread is decided from the denormalized conversation fields — no message
// counting. Good enough for badges, and one indexed query per poll.
const unreadForCustomer = (c) =>
  ['staff', 'system'].includes(c.lastMessageBy) &&
  (!c.customerLastReadAt || c.lastMessageAt > c.customerLastReadAt);

const unreadForAdmin = (c) =>
  c.lastMessageBy === 'customer' && (!c.adminLastReadAt || c.lastMessageAt > c.adminLastReadAt);

const shapeConversation = (c, viewer) => ({
  _id: c._id,
  type: c.type,
  orderNumber: c.orderNumber,
  subject: c.subject,
  status: c.status,
  lastMessageAt: c.lastMessageAt,
  lastMessagePreview: c.lastMessagePreview,
  lastMessageBy: c.lastMessageBy,
  unread: viewer === 'admin' ? unreadForAdmin(c) : unreadForCustomer(c),
});

const shapeMessage = (m) => ({
  _id: m._id,
  authorType: m.authorType,
  authorName: m.authorName,
  body: m.body,
  createdAt: m.createdAt,
  // System messages additionally carry their machine code + params so the
  // storefront can render them in the visitor's language (the Arabic body
  // stays the fallback). Absent on customer/staff messages — shape unchanged.
  ...(m.systemCode ? { systemCode: m.systemCode, systemParams: m.systemParams || null } : {}),
});

async function loadMessages(conversationId, after, limit = PAGE_LIMIT) {
  const query = { conversation: conversationId };
  if (after && mongoose.isValidObjectId(after)) query._id = { $gt: after };
  const messages = await ChatMessage.find(query)
    .sort({ _id: 1 })
    .limit(Math.min(Number(limit) || PAGE_LIMIT, PAGE_LIMIT));
  return messages.map(shapeMessage);
}

// Message authorship for staff replies: every staff member is a User doc
// (Discord session). The display name is snapshotted onto the message at send
// time. Historical messages may still carry authorAdminId from the removed
// email/password admin login — that field is read-only history now.
async function staffAuthor(req) {
  if (req.adminUserId) {
    const u = await User.findById(req.adminUserId).select('globalName username');
    return {
      authorUserId: req.adminUserId,
      authorName: u?.globalName || u?.username || 'الإدارة',
    };
  }
  return { authorName: 'الإدارة' };
}

// ---------------------------------------------------------------------------
// Staff endpoints — registered BEFORE router.use(requireUser) so the staff
// gate (requireTicketStaff) decides access instead of the customer gate.
// requireTicketStaff: whoever handles Discord tickets handles site chat too.
// ---------------------------------------------------------------------------

router.get('/admin/conversations', requireTicketStaff, async (req, res, next) => {
  try {
    const filter = {};
    if (['open', 'closed'].includes(req.query.status)) filter.status = req.query.status;
    if (['order', 'support'].includes(req.query.type)) filter.type = req.query.type;
    const conversations = await Conversation.find(filter)
      .sort({ lastMessageAt: -1 })
      .limit(200)
      .populate('user', 'username globalName avatar avatarUrl discordId');
    res.json(
      conversations.map((c) => ({
        ...shapeConversation(c, 'admin'),
        user: c.user
          ? {
              _id: c.user._id,
              username: c.user.username,
              globalName: c.user.globalName,
              avatar: c.user.avatar,
              avatarUrl: c.user.avatarUrl,
              discordId: c.user.discordId,
            }
          : null,
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.get('/admin/unread', requireTicketStaff, async (req, res, next) => {
  try {
    const count = await Conversation.countDocuments({
      status: 'open',
      lastMessageBy: 'customer',
      $or: [{ adminLastReadAt: null }, { $expr: { $gt: ['$lastMessageAt', '$adminLastReadAt'] } }],
    });
    res.json({ count });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/conversations/:id/messages', requireTicketStaff, async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    const conv = await Conversation.findById(req.params.id);
    if (!conv) return res.status(404).json({ message: 'المحادثة غير موجودة' });
    res.json(await loadMessages(conv._id, req.query.after, req.query.limit));
  } catch (err) {
    next(err);
  }
});

router.post('/admin/conversations/:id/messages', requireTicketStaff, async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    const body = cleanMessageBody(req.body?.body);
    if (!body) return res.status(400).json({ message: 'اكتب رسالة أولاً' });
    const conv = await Conversation.findById(req.params.id);
    if (!conv) return res.status(404).json({ message: 'المحادثة غير موجودة' });
    if (conv.status !== 'open') {
      return res.status(400).json({ message: 'المحادثة مغلقة — أعد فتحها أولاً' });
    }
    const author = await staffAuthor(req);
    const message = await postMessage(conv, { authorType: 'staff', ...author, body });
    // A staff reply means the thread is handled — reads reset the notify throttle
    await Conversation.updateOne(
      { _id: conv._id },
      { $set: { adminLastReadAt: new Date() } }
    );
    res.status(201).json(shapeMessage(message));
  } catch (err) {
    next(err);
  }
});

router.post('/admin/conversations/:id/read', requireTicketStaff, async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    await Conversation.updateOne(
      { _id: req.params.id },
      { $set: { adminLastReadAt: new Date() } }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

async function setConversationStatus(req, res, next, status) {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    const conv = await Conversation.findById(req.params.id);
    if (!conv) return res.status(404).json({ message: 'المحادثة غير موجودة' });
    if (conv.status === status) return res.json(shapeConversation(conv, 'admin'));
    const author = await staffAuthor(req);
    conv.status = status;
    conv.closedAt = status === 'closed' ? new Date() : null;
    conv.closedBy =
      status === 'closed' ? { kind: 'staff', name: author.authorName } : { kind: '', name: '' };
    await conv.save();
    await postMessage(conv, {
      authorType: 'system',
      authorName: 'النظام',
      body:
        status === 'closed'
          ? `أُغلقت المحادثة بواسطة ${author.authorName}.`
          : `أُعيد فتح المحادثة بواسطة ${author.authorName}.`,
    });
    logTicketEvent({
      title: status === 'closed' ? '🔒 أُغلقت محادثة موقع' : '🔓 أُعيد فتح محادثة موقع',
      color: status === 'closed' ? COLORS.warn : COLORS.success,
      fields: [
        {
          name: 'المحادثة',
          value: conv.type === 'order' ? `طلب ${conv.orderNumber || ''}` : `دعم — ${conv.subject}`,
        },
        { name: 'بواسطة', value: author.authorName },
      ],
    }).catch(() => {});
    res.json(shapeConversation(conv, 'admin'));
  } catch (err) {
    next(err);
  }
}

router.post('/admin/conversations/:id/close', requireTicketStaff, (req, res, next) =>
  setConversationStatus(req, res, next, 'closed')
);
router.post('/admin/conversations/:id/reopen', requireTicketStaff, (req, res, next) =>
  setConversationStatus(req, res, next, 'open')
);

// ---------------------------------------------------------------------------
// Customer endpoints — everything below requires the customer cookie session
// ---------------------------------------------------------------------------
router.use(requireUser);

router.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await Conversation.find({ user: req.userId })
      .sort({ lastMessageAt: -1 })
      .limit(50);
    res.json(conversations.map((c) => shapeConversation(c, 'customer')));
  } catch (err) {
    next(err);
  }
});

router.get('/unread', async (req, res, next) => {
  try {
    const conversations = await Conversation.find({ user: req.userId, status: 'open' }).select(
      'lastMessageAt lastMessageBy customerLastReadAt'
    );
    res.json({ count: conversations.filter(unreadForCustomer).length });
  } catch (err) {
    next(err);
  }
});

// Open (or reuse) the support conversation. Order conversations are never
// opened here — they are created by the order flow itself.
router.post('/conversations', async (req, res, next) => {
  try {
    // Same slot budget as Discord tickets: open site conversations and open
    // Discord tickets together must stay under maxOpenTickets
    const user = await User.findById(req.userId).select('discordId globalName username');
    if (!user) return res.status(401).json({ message: 'غير مصرح — يرجى تسجيل الدخول' });
    const limits = await resolveAbuseLimits();
    if (limits.maxOpenTickets > 0) {
      const openSlots = await countOpenTicketSlots(req.userId, user.discordId || '');
      const existing = await Conversation.findOne({
        user: req.userId,
        type: 'support',
        status: 'open',
      });
      // Reusing the existing support conversation never needs a new slot
      if (!existing && openSlots >= limits.maxOpenTickets) {
        return res.status(400).json({
          message: `لديك ${openSlots} محادثات/تذاكر مفتوحة — أغلق إحداها قبل فتح محادثة جديدة (الحد ${limits.maxOpenTickets})`,
        });
      }
    }

    const { conversation } = await getOrCreateSupportConversation(
      req.userId,
      String(req.body?.subject || '')
    );

    const body = cleanMessageBody(req.body?.body);
    if (body) {
      await postMessage(conversation, {
        authorType: 'customer',
        authorUserId: req.userId,
        authorName: user.globalName || user.username || 'عميل',
        body,
      });
      notifyAdminsOfCustomerMessage(conversation, user.globalName || user.username, body).catch(
        () => {}
      );
    }
    res.status(201).json(shapeConversation(conversation, 'customer'));
  } catch (err) {
    next(err);
  }
});

router.get('/conversations/:id/messages', async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    // Ownership on every :id — a customer can only ever see their own thread
    const conv = await Conversation.findOne({ _id: req.params.id, user: req.userId });
    if (!conv) return res.status(404).json({ message: 'المحادثة غير موجودة' });
    res.json(await loadMessages(conv._id, req.query.after, req.query.limit));
  } catch (err) {
    next(err);
  }
});

router.post('/conversations/:id/messages', async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    const body = cleanMessageBody(req.body?.body);
    if (!body) return res.status(400).json({ message: 'اكتب رسالة أولاً' });
    const conv = await Conversation.findOne({ _id: req.params.id, user: req.userId });
    if (!conv) return res.status(404).json({ message: 'المحادثة غير موجودة' });
    if (conv.status !== 'open') {
      return res.status(400).json({ message: 'المحادثة مغلقة — افتح محادثة دعم جديدة إذا احتجت' });
    }
    const user = await User.findById(req.userId).select('globalName username');
    const authorName = user?.globalName || user?.username || 'عميل';
    const message = await postMessage(conv, {
      authorType: 'customer',
      authorUserId: req.userId,
      authorName,
      body,
    });
    notifyAdminsOfCustomerMessage(conv, authorName, body).catch(() => {});
    res.status(201).json(shapeMessage(message));
  } catch (err) {
    next(err);
  }
});

router.post('/conversations/:id/read', async (req, res, next) => {
  try {
    if (badId(req.params.id)) return res.status(400).json({ message: 'معرّف غير صالح' });
    await Conversation.updateOne(
      { _id: req.params.id, user: req.userId },
      { $set: { customerLastReadAt: new Date() } }
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
