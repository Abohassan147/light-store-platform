import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import mongoose from 'mongoose';
import publicRoutes from './routes/public.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import ordersRoutes from './routes/orders.js';
import couponsRoutes from './routes/coupons.js';
import cartRoutes from './routes/cart.js';
import chatRoutes from './routes/chat.js';
import reviewsRoutes from './routes/reviews.js';
import stripeWebhook from './routes/stripeWebhook.js';
import { peekUserId } from './middleware/auth.js';
import { apiLogger, flushApiLogQueue } from './middleware/apiLogger.js';
import { recordSecurityEvent } from './lib/securityEvents.js';
import { localeMiddleware } from './middleware/locale.js';
import { notFoundHandler, errorHandler } from './lib/httpErrors.js';
import { seoPageHandler, robotsHandler, sitemapHandler } from './lib/seoRender.js';
import { startBot, client as discordClient } from './lib/discordBot.js';
import { startOrderExpirySweeper } from './lib/orderExpiry.js';
import { startTicketInactivitySweeper } from './lib/ticketInactivity.js';
import { initFx, startFxSweeper } from './lib/fx.js';
import { logError, logSystemEvent } from './lib/discordLog.js';

const app = express();

// Production runs behind nginx: needed for correct client IPs in
// express-rate-limit and policyAcceptance.ipAddress. Harmless without a proxy.
app.set('trust proxy', 1);

app.use(helmet());

// CORS never reflects arbitrary origins in production. With credentials enabled,
// a permissive origin:true would be unsafe, so production refuses to start
// unless CLIENT_URL is configured. The origin:true fallback only applies to
// local/dev where CLIENT_URL is commonly unset.
if (process.env.NODE_ENV === 'production' && !process.env.CLIENT_URL) {
  console.error('CLIENT_URL must be set in production — refusing to start with permissive CORS');
  process.exit(1);
}
app.use(
  cors({
    origin: process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',') : true,
    credentials: true,
  })
);

// Monitoring Center request logging. Mounted BEFORE the Stripe webhook so
// webhook deliveries get a request id + timing too — safe because the logger
// only observes res 'finish' and never reads or parses the body (the raw
// Buffer required for signature verification is explicitly skipped).
app.use(apiLogger());

// Stripe webhook needs the raw body for signature verification,
// so it is mounted BEFORE express.json()
app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhook);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
// req.locale ('ar' | 'en') for every request — /en path prefix, X-Locale
// header, ls_locale cookie, Accept-Language, then the Arabic default
app.use(localeMiddleware);

// Rate-limit hits are rejected attempts → persisted SecurityEvent (with IP,
// for the Monitoring Center) + Discord security channel (method+path only:
// never the IP, never the user agent, never the body — unchanged contract).
const rateLimitHandler = (name) => (req, res, next, options) => {
  recordSecurityEvent({
    type: 'rate_limited',
    severity: 'low',
    userId: peekUserId(req) || null,
    ip: req.ip || '',
    route: `${req.method} ${req.originalUrl || req.path || ''}`.slice(0, 200),
    requestId: req.requestId,
    description: `تجاوز حد المحاولات (rate limit) — ${name}`,
  }).catch(() => {});
  res.status(options.statusCode).json(options.message);
};

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'محاولات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('auth'),
});

// Signed-in customers get their OWN budget; anonymous callers fall back to the
// IP. Keying everything by IP punished whole offices behind one NAT for what a
// single visitor did.
// requireUser runs INSIDE the routers, i.e. after these limiters, so req.userId
// does not exist yet — the id has to come from the cookie (cookieParser is
// mounted above). The literal ipKeyGenerator call is also what satisfies
// express-rate-limit v8's IPv6 guard (ERR_ERL_KEY_GEN_IPV6).
const userOrIpKey = (req) => {
  const uid = peekUserId(req);
  return uid ? `u:${uid}` : ipKeyGenerator(req.ip);
};

// Reads and writes get separate budgets. They used to share one: a customer
// refreshing "طلباتي" after returning from Stripe burned the budget they
// needed to actually place an order.
const orderReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method !== 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('orders-read'),
});

// The real per-account caps (unpaid orders, open tickets, cooldown) live in
// lib/abuseLimits.js and survive restarts and multiple processes; this is only
// the coarse outer wall.
const orderWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method === 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('orders-write'),
});

// The cart preview is a READ that the cart page calls on every edit
// (debounced). Generous on purpose: it writes nothing, and starving it would
// leave the customer looking at stale prices.
const cartLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('cart'),
});

// Separate budget for coupon checks so typos while trying a code don't
// consume the (tighter) order-creation budget — still small enough to make
// brute-forcing codes impractical
const couponLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'محاولات كثيرة على أكواد الخصم — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('coupons'),
});

// Chat is polled (no websockets): reads get a budget sized for the widget's
// 20s unread poll + 5s open-thread poll and the admin inbox; writes are
// human-paced messages.
const chatReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method !== 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('chat-read'),
});

const chatWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method === 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'رسائل كثيرة — انتظر قليلاً ثم حاول مجدداً' },
  handler: rateLimitHandler('chat-write'),
});

// Reviews: the eligibility check is a read the service page fires on load;
// submissions are rare, human-paced and each one costs an admin a moderation
// decision — so the write budget is deliberately tight.
const reviewReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method !== 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('reviews-read'),
});

const reviewWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKey,
  skip: (req) => req.method === 'GET',
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'محاولات تقييم كثيرة — حاول مجدداً بعد قليل' },
  handler: rateLimitHandler('reviews-write'),
});

/* The admin panel was the only route group with no budget at all. It is
   authenticated, so this is not an anti-abuse wall like the storefront
   limiters — it is a ceiling on what ONE compromised or misbehaving admin
   session can cost, and the Monitoring Center made that matter: its overview
   runs several aggregations per call.

   Sized from the panel's real behaviour: AdminLayout polls two /api/admin
   endpoints once a minute (~30 per window) and everything else is
   human-paced browsing. Site chat polls far harder but lives under
   /api/chat with its own budget. 600 leaves ~20x headroom. */
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'طلبات كثيرة — انتظر قليلاً ثم حدّث الصفحة' },
  handler: rateLimitHandler('admin'),
});

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api', publicRoutes);
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/orders', orderReadLimiter, orderWriteLimiter, ordersRoutes);
app.use('/api/cart', cartLimiter, cartRoutes);
app.use('/api/chat', chatReadLimiter, chatWriteLimiter, chatRoutes);
app.use('/api/coupons', couponLimiter, couponsRoutes);
app.use('/api/reviews', reviewReadLimiter, reviewWriteLimiter, reviewsRoutes);
app.use('/api/admin', adminLimiter, adminRoutes);

// ---- SEO layer (public HTML only) ----
// robots.txt + sitemap.xml are generated dynamically, and every non-API page
// request is answered with the SPA's index.html carrying the correct per-page
// <head> (title/description/canonical/OG/JSON-LD) already injected. Renamed
// slugs 301, missing services 404. nginx serves the hashed static assets
// directly and only proxies page routes here (see deploy config).
app.get('/robots.txt', robotsHandler);
app.get('/sitemap.xml', sitemapHandler);
app.use(seoPageHandler);

// Terminal handlers — extracted to lib/httpErrors.js so the response
// contract (message + stable code, no stack traces) is unit-testable.
app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

async function start() {
  if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
    console.error('Missing required env vars: MONGO_URI and JWT_SECRET must be set in .env');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  console.log('MongoDB connected');
  startBot(); // no-op when unconfigured; login failures never stop the API
  // 24h unpaid-order auto-cancel (backstop for missed Stripe expiry webhooks)
  startOrderExpirySweeper();
  // 12h/48h reminders + 72h auto-close for quote tickets awaiting the customer
  startTicketInactivitySweeper();
  // Multi-currency: load stored FX rates + config now, then refresh on a
  // schedule. A store with no rates simply serves the USD base only.
  await initFx();
  startFxSweeper();
  // Bind to loopback only: nginx reverse-proxies to 127.0.0.1:5000, so the API
  // never needs a public interface. Keeps port 5000 unreachable from outside.
  app.listen(PORT, '127.0.0.1', () => console.log(`LIGHT STORE API running on port ${PORT}`));
}

// Gives a crash/shutdown log up to 2s to reach Discord, never longer
const flushLog = (promise) =>
  Promise.race([promise.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);

// Process-level failures → errors log (best effort, sanitized inside logError).
// unhandledRejection: log and keep serving — one missed .catch must not kill
// live checkouts. uncaughtException: log then exit(1) so the process manager
// restarts a process whose state can no longer be trusted (same net behavior
// as before, plus the log line).
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
  logError({ module: 'process', operation: 'unhandledRejection', err: reason }).catch(() => {});
});
process.on('uncaughtException', async (err) => {
  console.error('Uncaught exception:', err);
  await flushLog(logError({ module: 'process', operation: 'uncaughtException', err }));
  process.exit(1);
});

// Graceful shutdown (SIGINT locally, SIGTERM under pm2/systemd) → system log,
// then close the Discord client and MongoDB before exiting.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received — starting graceful shutdown`);
  await flushLog(
    logSystemEvent({ title: 'بدء إيقاف آمن (Graceful Shutdown)', ok: true, lines: [`الإشارة: ${signal}`] })
  );
  // Drain any buffered API-request log rows before Mongo disconnects
  await flushLog(flushApiLogQueue());
  try {
    await discordClient?.destroy();
  } catch {}
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
