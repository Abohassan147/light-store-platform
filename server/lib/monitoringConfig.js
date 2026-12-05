// Central knobs for the Monitoring & Control Center. Every retention/sampling
// value is env-driven with a safe default so nothing is hard-coded across the
// logger, the models and the routes — docs/MONITORING.md documents each one.
// Read ONCE at module load (same discipline as lib/stripe.js): TTL indexes are
// declared at schema definition time, so a mid-flight env change could not
// apply anyway without a restart + index migration.

const num = (raw, fallback) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// API request logging on/off. Only the literal 'false' disables it — an unset
// variable keeps the safe default (enabled), matching STRIPE_ENABLED's style
// of explicit opt-out rather than silent behavior changes.
export const API_LOGGING_ENABLED = process.env.API_LOGGING_ENABLED !== 'false';

// Fraction of SUCCESSFUL (2xx/3xx) requests persisted. Errors, 4xx, 5xx and
// rate-limited requests are ALWAYS persisted regardless of sampling — losing
// a failure record defeats the point of the log.
export const API_LOG_SUCCESS_SAMPLE_RATE = Math.min(
  1,
  num(process.env.API_LOG_SUCCESS_SAMPLE_RATE, 1)
);

// Retention windows (days). Request logs carry a per-document expiresAt so
// successful requests and failures can age out on different schedules through
// ONE TTL index ({ expiresAt: 1 }, expireAfterSeconds: 0).
export const API_LOG_RETENTION_DAYS = num(process.env.API_LOG_RETENTION_DAYS, 30);
export const SECURITY_LOG_RETENTION_DAYS = num(process.env.SECURITY_LOG_RETENTION_DAYS, 90);

// Admin audit logs are deliberately NOT expired: they are the immutable trail
// of who did what. No env knob is offered on purpose — deleting audit history
// must be a conscious manual operation, never a config default.

// How long expired/revoked sessions stay visible in the Sessions tab before
// MongoDB purges them (the tab shows "recently expired" sessions on purpose).
export const SESSION_PURGE_DAYS = num(process.env.SESSION_PURGE_DAYS, 7);

// Overview aggregation cache (seconds). The overview runs several
// aggregations; caching them briefly keeps a dashboard someone leaves open
// from re-running the pipelines every poll.
export const MONITORING_CACHE_SECONDS = num(process.env.MONITORING_CACHE_SECONDS, 30);

export const DAY_MS = 24 * 60 * 60 * 1000;

export const apiLogExpiry = (statusCode, now = Date.now()) => {
  // Failures keep the security retention window: a 500 from three weeks ago
  // is still evidence, a healthy 200 is not.
  const days = statusCode >= 400 ? SECURITY_LOG_RETENTION_DAYS : API_LOG_RETENTION_DAYS;
  return new Date(now + days * DAY_MS);
};

export const securityEventExpiry = (now = Date.now()) =>
  new Date(now + SECURITY_LOG_RETENTION_DAYS * DAY_MS);
