import { logError, sanitizeError } from './discordLog.js';
import { recordSecurityEvent } from './securityEvents.js';

// The app-wide terminal handlers, extracted from server.js so their response
// contract (message + stable code, never a stack trace or internal detail)
// is unit-testable without booting the server.

// Only unmatched /api/* (and non-GET unknowns) reach this — JSON, not HTML.
export const notFoundHandler = (req, res) =>
  res.status(404).json({ message: 'المسار غير موجود', code: 'not_found' });

// Central error handler — keeps stack traces out of responses.
// Real 500s go to the errors log (sanitized); expected 400s do not.
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  // Client-caused errors are the caller's fault, not a server fault: answer 400
  // and DON'T flood the errors log (Discord) with them. Covers Mongoose
  // validation/cast, a malformed JSON body (body-parser 'entity.parse.failed',
  // which previously fell through to a misleading 500), and any error that
  // already carries a 4xx status (e.g. payload too large).
  const clientStatus = err.status || err.statusCode;
  if (
    err.name === 'ValidationError' ||
    err.name === 'CastError' ||
    err.type === 'entity.parse.failed' ||
    (Number.isInteger(clientStatus) && clientStatus >= 400 && clientStatus < 500)
  ) {
    // Monitoring: the API request log records the sanitized error name/kind
    // even for client-caused 400s — cheap and useful when debugging a client.
    if (res.locals) res.locals.monitorError = sanitizeError(err);
    return res.status(400).json({ message: 'بيانات غير صالحة', code: 'invalid_payload' });
  }
  console.error(err);
  if (res.locals) res.locals.monitorError = sanitizeError(err);
  logError({
    module: 'server.js',
    operation: `${req.method} ${req.path}`,
    err,
  }).catch(() => {});
  // Unexpected 500s are also security-relevant (crash probing, injection
  // attempts). recordSecurityEvent dedupes bursts and never throws.
  recordSecurityEvent({
    type: 'server_error',
    severity: 'high',
    userId: req.userId || req.adminUserId || null,
    ip: req.ip || '',
    route: `${req.method} ${req.path || ''}`.slice(0, 200),
    requestId: req.requestId,
    description: 'خطأ خادم غير متوقع (500)',
    forwardToDiscord: false, // logError above already alerted the errors channel
  }).catch(() => {});
  res.status(500).json({ message: 'حدث خطأ في الخادم', code: 'server_error' });
};
