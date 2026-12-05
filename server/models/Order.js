import mongoose from 'mongoose';

// Atomic counter so order numbers are generated server-side and never collide
const counterSchema = new mongoose.Schema({
  _id: String,
  seq: { type: Number, default: 0 },
});
const Counter = mongoose.models.Counter || mongoose.model('Counter', counterSchema);

export const ORDER_STATUSES = [
  'quote_requested',
  'pending_payment',
  'paid',
  'in_progress',
  'delivered',
  'completed',
  'cancelled',
  'refunded',
  'payment_failed',
  // Quote ticket auto-closed for customer inactivity (lib/ticketInactivity.js).
  // NOT a payment state: the only ways out are the customer-facing
  // reopen-ticket endpoint (back to quote_requested) or a manual admin change.
  'abandoned',
];

export const PAYMENT_STATUSES = [
  'not_required',
  'pending',
  'paid',
  'failed',
  'cancelled',
  'refunded',
];

// One cart line. The snapshot has the same shape as the order-level one, for
// the same reason: what an order shows, grants and revokes is fixed at order
// time and never re-read from a service that may have changed since.
const orderItemSchema = new mongoose.Schema(
  {
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    serviceSnapshot: {
      title: { type: String, default: '' },
      slug: { type: String, default: '' },
      category: { type: String, default: '' },
      price: { type: String, default: '' },
      priceType: { type: String, default: 'quote' },
      currency: { type: String, default: 'usd' },
      discordRoleId: { type: String, default: '' },
    },
    quantity: { type: Number, default: 1, min: 1 },
    // orderQuestions are defined PER SERVICE, so the answers live per line
    answers: [
      {
        question: { type: String, default: '' },
        answer: { type: String, default: '' },
      },
    ],
    pricing: {
      unitBasePrice: { type: Number, default: 0 },
      unitPrice: { type: Number, default: 0 }, // after the service discount
      serviceDiscountApplied: { type: Boolean, default: false },
      serviceDiscountPercent: { type: Number, default: 0 },
      lineBase: { type: Number, default: 0 }, // unitBasePrice × quantity
      lineServiceDiscountAmount: { type: Number, default: 0 },
      // This line's share of the CART-level coupon. Display/audit only — the
      // charge is always the single cart total (see routes/orders.js).
      lineCouponDiscountAmount: { type: Number, default: 0 },
      lineTotal: { type: Number, default: 0 },
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Every order created from now on carries items[], including single-service
    // and quote orders. The legacy top-level service/serviceSnapshot/answers
    // below are STILL written (from items[0]) so admin views, analytics, the
    // Discord ticket and the role/refund paths keep working untouched.
    // Orders created before this field exists are read through
    // lib/orderItems.js, which synthesizes the one-item view.
    items: { type: [orderItemSchema], default: [] },
    itemCount: { type: Number, default: 0 }, // distinct lines
    totalUnits: { type: Number, default: 0 }, // Σ quantity
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    serviceSnapshot: {
      title: { type: String, default: '' },
      slug: { type: String, default: '' },
      category: { type: String, default: '' },
      price: { type: String, default: '' },
      priceType: { type: String, default: 'quote' },
      currency: { type: String, default: 'usd' },
      // Discord role of the service AT ORDER TIME — grants and refunds use
      // this snapshot, so re-mapping a service later never changes what an
      // existing order grants or revokes. Empty for pre-snapshot orders
      // (those fall back to the live service value).
      discordRoleId: { type: String, default: '' },
    },
    customerNote: { type: String, default: '' },
    answers: [
      {
        question: { type: String, default: '' },
        answer: { type: String, default: '' },
      },
    ],
    status: { type: String, enum: ORDER_STATUSES, default: 'quote_requested' },
    paymentProvider: { type: String, enum: ['none', 'stripe'], default: 'none' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'not_required' },
    // Full price breakdown snapshotted at creation — old orders keep showing
    // the exact numbers they were created with even if the service/coupon
    // changes later. `amount` below always equals pricing.finalPrice for
    // payable orders (kept for backwards compatibility with stats/notify).
    pricing: {
      basePrice: { type: Number, default: 0 },
      serviceDiscountApplied: { type: Boolean, default: false },
      serviceDiscountPercent: { type: Number, default: 0 },
      serviceDiscountAmount: { type: Number, default: 0 },
      couponDiscountAmount: { type: Number, default: 0 },
      // Admin-set manual discount (quote/starts_from pricing) — 0 elsewhere
      manualDiscountAmount: { type: Number, default: 0 },
      finalPrice: { type: Number, default: 0 },
    },
    // Bumped every time the price is (re)approved. Stripe sessions carry the
    // version in metadata; the webhook refuses to mark an order paid from a
    // session created for an older price. Old orders default to 1.
    pricingVersion: { type: Number, default: 1 },
    // Optional admin note shown to the customer with the approved price
    priceNote: { type: String, default: '' },
    // Audit trail for manual pricing — who approved what, when. The identity
    // comes from the authenticated admin session, never from the browser.
    priceHistory: [
      {
        setByAdmin: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        setByName: { type: String, default: '' },
        previousAmount: { type: Number, default: 0 },
        newAmount: { type: Number, default: 0 },
        note: { type: String, default: '' },
        at: { type: Date, default: null },
      },
    ],
    // Set by the webhook when a verified-signature payment does NOT match the
    // order (amount/currency/pricing version). The order is deliberately NOT
    // marked paid — an admin must resolve it manually.
    needsAdminReview: { type: Boolean, default: false },
    adminReviewReason: { type: String, default: '' },
    // Coupon snapshot (only set when a coupon was actually applied).
    // usageCounted is the idempotency lock: the Stripe webhook flips it
    // atomically exactly once, so duplicate events never double-count.
    coupon: {
      couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', default: null },
      code: { type: String, default: '' },
      type: { type: String, default: '' },
      value: { type: Number, default: 0 },
      discountAmount: { type: Number, default: 0 },
      usageCounted: { type: Boolean, default: false },
    },
    // Stock reservation snapshot (only orders that actually reserved units —
    // i.e. at least one line's service had stockEnabled at order time — carry
    // lines here). released/committed are the atomic idempotency locks
    // (lib/stock.js): a reservation is released OR committed exactly once,
    // never both. expiresAt = reservedAt + STOCK_RESERVATION_MS (60min); the
    // sweeper in lib/orderExpiry.js frees expired holds — the order itself
    // stays payable, it just no longer freezes stock.
    stockReservation: {
      lines: [
        {
          service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service' },
          quantity: { type: Number, default: 1, min: 1 },
          _id: false,
        },
      ],
      reservedAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
      released: { type: Boolean, default: false },
      releasedAt: { type: Date, default: null },
      committed: { type: Boolean, default: false },
      committedAt: { type: Date, default: null },
    },
    // Idempotency lock for the sales counter (lib/stock.js recordSoldCount):
    // flipped atomically exactly once per order, so duplicate webhook
    // deliveries and admin retries can never double-count a sale.
    soldCounted: { type: Boolean, default: false },
    amount: { type: Number, default: 0 },
    // When the CURRENT payment window opened: set at creation for directly
    // payable orders, reset on price approval and on a customer payment retry.
    // The auto-cancel sweeper (lib/orderExpiry.js) cancels orders unpaid for
    // 24h from this moment. Null on quote orders and pre-feature orders
    // (those fall back to the last price approval, then createdAt).
    pendingPaymentSince: { type: Date, default: null },
    // First transition to in_progress. The refund policy's central test is
    // "before/after work started" — without this stamp that test has no
    // evidence in a dispute. Set once, never cleared (a later status change
    // back and forth doesn't erase the fact work began).
    workStartedAt: { type: Date, default: null },
    // Amount returned to the customer (partial refunds). Loyalty-tier spend
    // counts amount - refundedAmount; a fully refunded order (status
    // 'refunded') is excluded entirely regardless of this value.
    refundedAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'usd' },
    // Multi-currency snapshots: `amount` is charged in `currency` (the
    // customer's presentment choice); `amountUsd` is the same total in the
    // USD base and `fxRate` the USD→currency rate used, both frozen at
    // pricing time. Reporting and loyalty math aggregate on
    // { $ifNull: ['$amountUsd', '$amount'] } — absent on legacy orders means
    // `amount` was already USD. Null (not 0) so that rule works.
    amountUsd: { type: Number, default: null },
    fxRate: { type: Number, default: null },
    stripeSessionId: { type: String, default: '' },
    stripePaymentIntentId: { type: String, default: '' },
    paidAt: { type: Date, default: null },
    paymentFailureReason: { type: String, default: '' },
    // Last processed Stripe event — diagnostic trail for "why is this order
    // still pending?" questions, never used for authorization
    stripeLastEventId: { type: String, default: '' },
    stripeLastEventType: { type: String, default: '' },
    stripeLastEventAt: { type: Date, default: null },
    discordTicketUrl: { type: String, default: '' },
    // Bot-managed ticket channel + paid-role state (snowflakes as strings).
    // discordRoleGranted doubles as the idempotency lock for role grants.
    discordTicketChannelId: { type: String, default: '' },
    // In-site conversation opened when NO Discord ticket could be created
    // (customer has no Discord / not in guild / bot down). Reaches the
    // customer payload automatically — deliberately not hidden.
    chatConversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', default: null },
    discordRoleGranted: { type: Boolean, default: false },
    // The service roles this order ACTUALLY granted. A refund takes back
    // exactly what was given rather than re-deriving it from a service that
    // may have been re-mapped since. Empty for orders granted before this
    // field existed — lib/orderRoles.js falls back to the snapshot for those.
    grantedRoleIds: { type: [String], default: [] },
    // Idempotency locks for the customer-lifecycle role bundle. Each is an
    // atomic claim (findOneAndUpdate) so duplicate webhook deliveries and
    // admin retries can never repeat a grant/removal or its roles-log line.
    discordPendingRoleGranted: { type: Boolean, default: false },
    discordPaidRolesGranted: { type: Boolean, default: false },
    discordRefundRolesRemovedAt: { type: Date, default: null },
    ticketCreatedAt: { type: Date, default: null },
    // Atomic claim for ticket creation after payment (and customer reopen).
    // Stripe redelivers webhooks, and the reopen button can be pressed from
    // two devices — whoever wins this claim creates the ONE channel. A claim
    // older than TICKET_CREATE_CLAIM_STALE_MS is considered dead (server
    // crashed between claim and channel creation) and may be re-taken.
    ticketCreateClaimedAt: { type: Date, default: null },
    // Inactivity tracking (lib/ticketActivity.js writes, lib/ticketInactivity.js
    // reads). Timestamps of the last human messages in the ticket channel —
    // the bot's own messages never count.
    ticketLastCustomerMessageAt: { type: Date, default: null },
    ticketLastStaffMessageAt: { type: Date, default: null },
    // 0 = none, 1 = 12h reminder sent, 2 = 48h reminder sent. Each transition
    // is an atomic claim so the sweeper never double-sends.
    ticketReminderStage: { type: Number, default: 0 },
    ticketAutoClosedAt: { type: Date, default: null },
    ticketReopenedAt: { type: Date, default: null },
    ticketReopenCount: { type: Number, default: 0 },
    // Same atomic-claim discipline for the ONE message the bot posts into the
    // customer's ticket after payment: two webhook deliveries racing each other
    // both saw a still-pending order and both announced the payment, so the
    // customer read "تم تأكيد الدفع" twice in their own ticket.
    ticketPaidNoticeAt: { type: Date, default: null },
    // Set when the ticket channel is closed; channel id stays for audit
    ticketClosedAt: { type: Date, default: null },
    ticketClosedBy: { type: String, default: '' }, // Discord ID of the closer
    adminNotes: { type: String, default: '' },
    // Legal proof of policy acceptance, snapshotted at creation time.
    // Required + must-be-true: an order can never exist without acceptance.
    policyAcceptance: {
      acceptedTerms: {
        type: Boolean,
        required: true,
        validate: { validator: (v) => v === true, message: 'acceptedTerms must be true' },
      },
      acceptedRefundPolicy: {
        type: Boolean,
        required: true,
        validate: { validator: (v) => v === true, message: 'acceptedRefundPolicy must be true' },
      },
      termsVersion: { type: Number, required: true },
      refundVersion: { type: Number, required: true },
      // Versions of the other public policies covered by the same checkout
      // consent. Optional (null) so orders predating these policies stay valid.
      privacyVersion: { type: Number, default: null },
      acceptableUseVersion: { type: Number, default: null },
      supportVersion: { type: Number, default: null },
      cookiesVersion: { type: Number, default: null },
      acceptedAt: { type: Date, required: true },
      ipAddress: { type: String, default: '' },
      userAgent: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

// Admin tabs filter on these constantly; orderNumber is already unique-indexed
orderSchema.index({ paymentStatus: 1 });
orderSchema.index({ status: 1 });
orderSchema.index({ paymentProvider: 1 });
orderSchema.index({ stripeSessionId: 1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ paidAt: -1 });
// Coupon usage/reservation counting (validation + admin stats)
orderSchema.index({ 'coupon.couponId': 1, paymentStatus: 1 });
// Per-customer abuse limits (lib/abuseLimits.js) — these run on EVERY
// checkout attempt, so they must not be collection scans
orderSchema.index({ user: 1, paymentStatus: 1 });
orderSchema.index({ user: 1, createdAt: -1 });
// Per-service reporting across cart lines (best sellers)
orderSchema.index({ 'items.service': 1 });
// Ticket-activity listener resolves channel → order on every guild message
// under the ticket category; partial so orders without a channel stay out.
orderSchema.index(
  { discordTicketChannelId: 1 },
  { partialFilterExpression: { discordTicketChannelId: { $gt: '' } } }
);
// Expired-reservation sweep (lib/orderExpiry.js): partial index so it only
// ever contains reservations that are still live — released/committed orders
// leave the index automatically.
orderSchema.index(
  { 'stockReservation.expiresAt': 1 },
  {
    partialFilterExpression: {
      // $type 'date' keeps orders that never reserved anything (expiresAt
      // stays null) out of the index entirely
      'stockReservation.expiresAt': { $type: 'date' },
      'stockReservation.released': false,
      'stockReservation.committed': false,
    },
  }
);

// Readable order numbers like LS-2026-000001, one sequence per year
orderSchema.statics.nextOrderNumber = async function () {
  const year = new Date().getFullYear();
  const counter = await Counter.findOneAndUpdate(
    { _id: `orders-${year}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `LS-${year}-${String(counter.seq).padStart(6, '0')}`;
};

export default mongoose.model('Order', orderSchema);
