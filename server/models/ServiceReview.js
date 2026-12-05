import mongoose from 'mongoose';

export const REVIEW_STATUSES = ['pending', 'approved', 'rejected'];

// One customer review of one service, tied to the order that proves the
// purchase. Reviews are born 'pending' and only ever shown publicly after an
// admin approves them; every moderation action re-derives the service's
// rating aggregates (lib/ratings.js recomputeServiceRating) from the approved
// set, so the aggregates can never drift from the source documents.
const serviceReviewSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Proof of purchase: the delivered/completed order that contained the
    // service. Verified at submission time (routes/reviews.js) and locked by
    // the unique index below — one review per service per order, forever.
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: '', maxlength: 1000, trim: true },
    status: { type: String, enum: REVIEW_STATUSES, default: 'pending', index: true },
    // Display-name snapshot at submission time — a later username change
    // never rewrites what published reviews show
    authorName: { type: String, default: '' },
    moderatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    moderatedAt: { type: Date, default: null },
    moderationNote: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: true }
);

// One review per (user, order, service): the duplicate-review lock the POST
// route relies on even under a double-submit race
serviceReviewSchema.index({ user: 1, order: 1, service: 1 }, { unique: true });
// The public read path: approved reviews of one service, newest first
serviceReviewSchema.index({ service: 1, status: 1, createdAt: -1 });

export default mongoose.model('ServiceReview', serviceReviewSchema);
