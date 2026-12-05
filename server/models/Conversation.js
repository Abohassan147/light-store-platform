import mongoose from 'mongoose';

// An in-site customer ↔ staff conversation. This is the communication path
// for customers without Discord (no guild ticket possible) and a general
// support channel for everyone else. Messages live in ChatMessage — separate
// docs, because live chat is append-heavy and polled by _id cursor.
const conversationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['order', 'support'], required: true },
    // One conversation per order, ever (unique sparse — support convs have no
    // order). Field must stay ABSENT on support conversations, never null×2.
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', unique: true, sparse: true },
    orderNumber: { type: String, default: '' },
    subject: { type: String, default: '' },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    // Read cursors (coarse, timestamp-based — enough for unread badges)
    customerLastReadAt: { type: Date, default: null },
    adminLastReadAt: { type: Date, default: null },
    // Denormalized list-view fields, updated on every post
    lastMessageAt: { type: Date, default: Date.now },
    lastMessagePreview: { type: String, default: '' },
    lastMessageBy: { type: String, enum: ['customer', 'staff', 'system', ''], default: '' },
    // Throttle for the Discord admin notification (see lib/chat.js)
    adminNotifiedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    closedBy: {
      kind: { type: String, enum: ['staff', 'customer', 'system', ''], default: '' },
      name: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

conversationSchema.index({ user: 1, status: 1 });
conversationSchema.index({ status: 1, lastMessageAt: -1 });

export default mongoose.model('Conversation', conversationSchema);
