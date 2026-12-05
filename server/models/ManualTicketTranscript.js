import mongoose from 'mongoose';

// Transcript of a closed Discord ticket — manual (panel) tickets AND website
// order tickets share this collection, distinguished by `source`. Saved at
// close time; the channel itself is deleted right after. Stores chat text and
// light metadata only: attachments are kept as URLs, files are never
// downloaded.

const messageSchema = new mongoose.Schema(
  {
    messageId: { type: String, default: '' },
    authorId: { type: String, default: '' },
    authorTag: { type: String, default: '' },
    authorBot: { type: Boolean, default: false },
    content: { type: String, default: '' }, // sliced to 4000 chars at save time
    createdAt: { type: Date, default: null },
    attachmentUrls: { type: [String], default: undefined },
  },
  { _id: false }
);

const manualTicketTranscriptSchema = new mongoose.Schema(
  {
    source: { type: String, enum: ['manual', 'order'], default: 'manual' },
    // Set only for source: 'order' — links the transcript back to the order
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    orderNumber: { type: String, default: '' },
    serviceTitle: { type: String, default: '' },
    guildId: { type: String, default: '' },
    channelId: { type: String, default: '', index: true },
    channelName: { type: String, default: '' },
    ownerId: { type: String, default: '', index: true },
    ownerTag: { type: String, default: '' },
    ticketType: { type: String, default: '' }, // order | support | inquiry | payment
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    closedById: { type: String, default: '' },
    closedByTag: { type: String, default: '' },
    status: { type: String, default: 'closed' },
    // Number of messages saved; the newest 2000 are kept if a ticket somehow
    // exceeds the cap (keeps documents far below Mongo's 16MB limit)
    messageCount: { type: Number, default: 0 },
    messages: [messageSchema],
  },
  { timestamps: true }
);

manualTicketTranscriptSchema.index({ closedAt: -1 });

export default mongoose.model('ManualTicketTranscript', manualTicketTranscriptSchema);
