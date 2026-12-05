import mongoose from 'mongoose';

// One document per persisted API request (middleware/apiLogger.js). This is a
// LOG, not application state: writes are batched fire-and-forget, reads are
// paginated and index-backed, and MongoDB itself ages documents out through
// the expiresAt TTL index — the app never has to run a cleanup job.
//
// Privacy contract (enforced upstream in apiLogger, restated here because the
// schema is where reviewers look): queryPreview/bodyPreview are SANITIZED
// JSON previews — password/token/cookie/authorization/payment-shaped keys are
// redacted and the whole string is truncated before it ever reaches Mongoose.
// Raw headers, cookies and the Stripe webhook body are never captured at all.
const apiRequestLogSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true },
    timestamp: { type: Date, required: true, default: Date.now },
    method: { type: String, default: '' },
    // Normalized route ("/api/orders/:id") — the grouping key for charts.
    route: { type: String, default: '' },
    // Actual path WITHOUT the query string (query params can carry sensitive
    // values; the sanitized preview below is the only place they appear).
    path: { type: String, default: '' },
    statusCode: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    // Who made the request, when known. userEmailSnapshot is denormalized on
    // purpose: log rows must stay meaningful after a user is deleted.
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    userEmailSnapshot: { type: String, default: '' },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    referrer: { type: String, default: '' },
    queryPreview: { type: String, default: '' },
    bodyPreview: { type: String, default: '' },
    responseSize: { type: Number, default: 0 },
    errorName: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    rateLimited: { type: Boolean, default: false },
    // 'admin' | 'store' | 'webhook' — which surface produced the request.
    source: { type: String, default: 'store' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // Per-document retention (lib/monitoringConfig.js): failures live longer
    // than healthy 2xx traffic, through the single TTL index below.
    expiresAt: { type: Date, required: true },
  },
  // Logs are immutable — no updatedAt, and createdAt is the explicit timestamp
  { timestamps: false }
);

apiRequestLogSchema.index({ timestamp: -1 });
apiRequestLogSchema.index({ requestId: 1 });
apiRequestLogSchema.index({ route: 1, timestamp: -1 });
apiRequestLogSchema.index({ statusCode: 1, timestamp: -1 });
apiRequestLogSchema.index({ userId: 1, timestamp: -1 });
apiRequestLogSchema.index({ ip: 1, timestamp: -1 });
apiRequestLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('ApiRequestLog', apiRequestLogSchema);
