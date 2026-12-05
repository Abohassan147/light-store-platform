import mongoose from 'mongoose';

// One chat message. authorName is a SNAPSHOT taken at send time — admins may
// be either a legacy Admin doc (Bearer) or a Discord-role User, and either
// may be renamed later; history must not rewrite itself.
const chatMessageSchema = new mongoose.Schema(
  {
    conversation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    authorType: { type: String, enum: ['customer', 'staff', 'system'], required: true },
    // Customer or Discord-role staff → User._id; legacy Bearer admin → Admin._id
    authorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    authorAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    authorName: { type: String, default: '' },
    // Plain text ONLY — the client renders this as a text node, never HTML
    body: { type: String, required: true, maxlength: 2000 },
    // System messages carry a machine code + params alongside the Arabic
    // body: an English UI renders the localized text from the code, the
    // Arabic UI (and the admin panel) keeps rendering body. Empty for
    // customer/staff messages and for pre-i18n history.
    systemCode: { type: String, default: '' },
    systemParams: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

// The poll cursor: ObjectIds are time-ordered, so ?after=<messageId> is a
// simple { conversation, _id: { $gt } } range scan on this index.
chatMessageSchema.index({ conversation: 1, _id: 1 });

export default mongoose.model('ChatMessage', chatMessageSchema);
