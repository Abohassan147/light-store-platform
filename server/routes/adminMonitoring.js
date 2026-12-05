import { Router } from 'express';
import mongoose from 'mongoose';
import os from 'os';
import fs from 'fs/promises';
import User from '../models/User.js';
import Order from '../models/Order.js';
import SiteSettings from '../models/SiteSettings.js';
import ApiRequestLog from '../models/ApiRequestLog.js';
import SecurityEvent, { SECURITY_SEVERITIES, SECURITY_EVENT_TYPES } from '../models/SecurityEvent.js';
import AdminAuditLog from '../models/AdminAuditLog.js';
import UserSession from '../models/UserSession.js';
import {
  requireSuperAdmin,
  isSuperAdminLevel,
  isAdminUser,
  adminDiscordIds,
} from '../middleware/auth.js';
import { auditAdmin, adminActor } from '../lib/adminAudit.js';
import { recordSecurityEvent } from '../lib/securityEvents.js';
import {
  revokeAllSessionsForUser,
  revokeSessionById,
  sessionFingerprint,
} from '../lib/sessionGuard.js';
import { maskEmail, maskIp } from '../lib/masking.js';
import { PAID_ACTIVE_MATCH, NET_AMOUNT_EXPR } from '../lib/orderStats.js';
import { botReady } from '../lib/discordBot.js';
import { stripeEnabled } from '../lib/stripe.js';
import {
  MONITORING_CACHE_SECONDS,
  API_LOGGING_ENABLED,
  API_LOG_SUCCESS_SAMPLE_RATE,
  API_LOG_RETENTION_DAYS,
  SECURITY_LOG_RETENTION_DAYS,
} from '../lib/monitoringConfig.js';

// مركز المراقبة والتحكم — Monitoring & Control Center API.
// Mounted inside routes/admin.js AFTER requireAdmin, so every endpoint here
// is at least Admin/Manager. The split within:
//   - Admin + Manager: overview, users list, request/security-event VIEWS —
//     with emails and IPs masked for managers (lib/masking.js).
//   - Super admin only (requireSuperAdmin = live Discord Admin role or the
//     ADMIN_DISCORD_IDS emergency list): every mutation
//     (suspend/block, role change, session revocation, BULK event review)
//     plus system health internals and the audit trail. Reviewing a single
//     security event is the one mutation left open to managers on purpose —
//     it is their day-to-day triage work and is fully audited.
// Every list is server-side paginated and index-backed; every free-text
// search is regex-escaped and length-capped; page sizes are clamped.

const router = Router();

// ---------- shared validation helpers ----------

const MAX_PAGE_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_MS = { '1h': 3600e3, '24h': DAY_MS, '7d': 7 * DAY_MS, '30d': 30 * DAY_MS };
// Expensive reports refuse to scan more than this, whatever the caller asks
const MAX_RANGE_MS = 90 * DAY_MS;

const escapeRx = (term) =>
  String(term).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parsePage = (req) => Math.max(1, Math.trunc(Number(req.query.page)) || 1);
const parseLimit = (req, fallback = 20) =>
  Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(Number(req.query.limit)) || fallback));

/* Window boundaries are snapped to the minute.

   The overview cache is keyed by the resolved from/to. Unsnapped, a caller
   passing millisecond-precision timestamps (a UI sending Date.now(), or
   someone deliberately jittering the value) mints a brand-new cache key on
   every request, so every call re-runs the aggregation pipeline and the
   20-entry cache just thrashes. Snapping collapses that jitter into one key
   per minute. It is applied to the QUERY as well, not only the key, so the
   cached payload always describes exactly the window it was computed for —
   quantising the key alone would serve one window's numbers for another. */
const MINUTE_MS = 60_000;
const floorMinute = (ms) => new Date(Math.floor(ms / MINUTE_MS) * MINUTE_MS);
const ceilMinute = (ms) => new Date(Math.ceil(ms / MINUTE_MS) * MINUTE_MS);

// Time window from ?range= preset or ?from/?to custom pair. Custom windows
// are clamped to MAX_RANGE_MS instead of erroring — the UI shows what it got.
function resolveRange(query, fallback = '24h') {
  const now = Date.now();
  if (query.from || query.to) {
    const rawTo = query.to ? new Date(query.to) : new Date(now);
    const rawFrom = query.from ? new Date(query.from) : new Date(rawTo.getTime() - RANGE_MS[fallback]);
    if (Number.isNaN(rawFrom.getTime()) || Number.isNaN(rawTo.getTime()) || rawTo <= rawFrom) {
      return null;
    }
    const to = ceilMinute(rawTo.getTime());
    const from =
      rawTo - rawFrom > MAX_RANGE_MS
        ? floorMinute(to.getTime() - MAX_RANGE_MS)
        : floorMinute(rawFrom.getTime());
    return { from, to, clamped: rawTo - rawFrom > MAX_RANGE_MS };
  }
  const ms = RANGE_MS[query.range] || RANGE_MS[fallback];
  return { from: floorMinute(now - ms), to: ceilMinute(now) };
}

// Chart bucketing without $dateTrunc (works on older MongoDB): hourly for
// windows up to 48h, daily beyond. Timezone follows the analytics dashboard.
const ANALYTICS_TZ = process.env.ANALYTICS_TZ || 'UTC';
const bucketStage = (from, to) => ({
  $dateToString: {
    date: '$timestamp',
    format: to - from <= 48 * 3600e3 ? '%Y-%m-%d %H:00' : '%Y-%m-%d',
    timezone: ANALYTICS_TZ,
  },
});

const isFull = (req) => isSuperAdminLevel(req.adminLevel);

const validObjectId = (value) => mongoose.isValidObjectId(value);

// ---------- serializers (data minimization happens HERE) ----------

function userListView(user, stats, full) {
  return {
    _id: user._id,
    username: user.username,
    globalName: user.globalName,
    email: full ? user.email : maskEmail(user.email),
    emailVerified: user.emailVerified,
    discordId: user.discordId || '',
    hasGoogle: !!user.googleId,
    role: user.role,
    status: user.status || 'active',
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    locale: user.locale,
    ordersCount: stats?.ordersCount || 0,
    totalSpent: Math.round((stats?.totalSpent || 0) * 100) / 100,
    lastOrderAt: stats?.lastOrderAt || null,
    activeSessions: stats?.activeSessions || 0,
    securityEvents: stats?.securityEvents || 0,
  };
}

function sessionView(session, full) {
  const now = Date.now();
  const status = session.revoked
    ? 'revoked'
    : session.expiresAt && session.expiresAt.getTime() < now
      ? 'expired'
      : 'active';
  return {
    _id: session._id,
    user: session.user
      ? {
          _id: session.user._id,
          username: session.user.username,
          globalName: session.user.globalName,
          email: full ? session.user.email : maskEmail(session.user.email),
        }
      : null,
    userType: session.userType,
    provider: session.provider,
    // NEVER the sidHash itself — a short display fingerprint only
    fingerprint: sessionFingerprint(session.sidHash),
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
    ip: full ? session.ip : maskIp(session.ip),
    userAgent: session.userAgent,
    expiresAt: session.expiresAt,
    status,
    revokedAt: session.revokedAt,
    revokedBy: session.revokedBy,
  };
}

function requestView(log, full, { withPreviews = false } = {}) {
  const base = {
    _id: log._id,
    requestId: log.requestId,
    timestamp: log.timestamp,
    method: log.method,
    route: log.route,
    path: log.path,
    statusCode: log.statusCode,
    durationMs: log.durationMs,
    userId: log.userId?._id || log.userId || null,
    user: log.userId?._id
      ? {
          _id: log.userId._id,
          username: log.userId.username,
          globalName: log.userId.globalName,
          email: full ? log.userId.email : maskEmail(log.userId.email),
        }
      : null,
    // Legacy email/password admins carry no User document, so the row would
    // otherwise read "anonymous" for a clearly authenticated admin call.
    legacyAdmin: !log.userId && !!log.adminId,
    ip: full ? log.ip : maskIp(log.ip),
    userAgent: log.userAgent,
    responseSize: log.responseSize,
    errorName: log.errorName,
    errorMessage: log.errorMessage,
    rateLimited: log.rateLimited,
    source: log.source,
  };
  if (withPreviews) {
    base.referrer = log.referrer;
    base.queryPreview = log.queryPreview;
    base.bodyPreview = log.bodyPreview;
  }
  return base;
}

function securityEventView(event, full) {
  return {
    _id: event._id,
    type: event.type,
    severity: event.severity,
    timestamp: event.timestamp,
    userId: event.userId?._id || event.userId || null,
    user: event.userId?._id
      ? {
          _id: event.userId._id,
          username: event.userId.username,
          globalName: event.userId.globalName,
          email: full ? event.userId.email : maskEmail(event.userId.email),
        }
      : null,
    ip: full ? event.ip : maskIp(event.ip),
    route: event.route,
    requestId: event.requestId,
    description: event.description,
    occurrences: event.occurrences,
    reviewed: event.reviewed,
    reviewedBy: event.reviewedBy,
    reviewedAt: event.reviewedAt,
    internalNote: event.internalNote,
  };
}

// ---------- GET /meta — UI bootstrap (level + config echoes) ----------
router.get('/meta', (req, res) => {
  res.json({
    level: req.adminLevel || '',
    super: isFull(req),
    loggingEnabled: API_LOGGING_ENABLED,
    successSampleRate: API_LOG_SUCCESS_SAMPLE_RATE,
    retentionDays: { api: API_LOG_RETENTION_DAYS, security: SECURITY_LOG_RETENTION_DAYS },
    severities: SECURITY_SEVERITIES,
    eventTypes: SECURITY_EVENT_TYPES,
  });
});

// ---------- GET /overview — aggregated stats + chart series ----------

// Brief in-memory cache: the overview runs ~8 pipelines and admins leave the
// tab open. Keyed by the resolved window, sized for a handful of ranges.
const overviewCache = new Map();

router.get('/overview', async (req, res, next) => {
  try {
    const range = resolveRange(req.query, '24h');
    if (!range) return res.status(400).json({ message: 'نطاق زمني غير صالح' });
    const { from, to } = range;

    const cacheKey = `${from.getTime()}|${to.getTime()}`;
    const cached = overviewCache.get(cacheKey);
    if (cached && Date.now() - cached.at < MONITORING_CACHE_SECONDS * 1000) {
      return res.json(cached.data);
    }

    const now = new Date();
    const dayAgo = new Date(Date.now() - DAY_MS);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const bucket = bucketStage(from, to);

    const [
      totalUsers,
      newUsersToday,
      suspendedUsers,
      blockedUsers,
      activeSessions,
      activeUsers24h,
      apiFacet,
      usersSeries,
      failedLogins,
      suspiciousOpen,
    ] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ createdAt: { $gte: startOfToday } }),
      User.countDocuments({ status: 'suspended' }),
      User.countDocuments({ status: 'blocked' }),
      UserSession.countDocuments({ revoked: false, expiresAt: { $gt: now } }),
      UserSession.distinct('user', { lastSeenAt: { $gte: dayAgo }, user: { $ne: null } }).then(
        (ids) => ids.length
      ),
      ApiRequestLog.aggregate([
        { $match: { timestamp: { $gte: from, $lte: to } } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  total: { $sum: 1 },
                  ok: { $sum: { $cond: [{ $lt: ['$statusCode', 400] }, 1, 0] } },
                  c4: {
                    $sum: {
                      $cond: [
                        { $and: [{ $gte: ['$statusCode', 400] }, { $lt: ['$statusCode', 500] }] },
                        1,
                        0,
                      ],
                    },
                  },
                  c5: { $sum: { $cond: [{ $gte: ['$statusCode', 500] }, 1, 0] } },
                  rateLimited: { $sum: { $cond: ['$rateLimited', 1, 0] } },
                  avgDuration: { $avg: '$durationMs' },
                },
              },
            ],
            series: [
              {
                $group: {
                  _id: bucket,
                  total: { $sum: 1 },
                  ok: { $sum: { $cond: [{ $lt: ['$statusCode', 400] }, 1, 0] } },
                  failed: { $sum: { $cond: [{ $gte: ['$statusCode', 400] }, 1, 0] } },
                  avgDuration: { $avg: '$durationMs' },
                },
              },
              { $sort: { _id: 1 } },
              { $limit: 400 },
            ],
            topRoutes: [
              { $group: { _id: { route: '$route', method: '$method' }, count: { $sum: 1 } } },
              { $sort: { count: -1 } },
              { $limit: 10 },
            ],
            statusDist: [
              {
                $group: {
                  _id: { $multiply: [{ $floor: { $divide: ['$statusCode', 100] } }, 100] },
                  count: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
            ],
          },
        },
      ]),
      User.aggregate([
        { $match: { createdAt: { $gte: from, $lte: to } } },
        {
          $group: {
            _id: {
              $dateToString: {
                date: '$createdAt',
                format: to - from <= 48 * 3600e3 ? '%Y-%m-%d %H:00' : '%Y-%m-%d',
                timezone: ANALYTICS_TZ,
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 400 },
      ]),
      SecurityEvent.countDocuments({
        timestamp: { $gte: from, $lte: to },
        type: { $in: ['failed_admin_login', 'oauth_login_failed', 'suspended_user_attempt', 'blocked_user_attempt'] },
      }),
      SecurityEvent.countDocuments({
        timestamp: { $gte: from, $lte: to },
        severity: { $in: ['medium', 'high', 'critical'] },
        reviewed: false,
      }),
    ]);

    const totals = apiFacet[0]?.totals?.[0] || {};
    const data = {
      range: { from, to, clamped: !!range.clamped },
      sampled: API_LOG_SUCCESS_SAMPLE_RATE < 1,
      users: {
        total: totalUsers,
        newToday: newUsersToday,
        active24h: activeUsers24h,
        suspended: suspendedUsers,
        blocked: blockedUsers,
      },
      sessions: { active: activeSessions },
      api: {
        total: totals.total || 0,
        ok: totals.ok || 0,
        failed: (totals.c4 || 0) + (totals.c5 || 0),
        c4: totals.c4 || 0,
        c5: totals.c5 || 0,
        rateLimited: totals.rateLimited || 0,
        avgDurationMs: Math.round((totals.avgDuration || 0) * 10) / 10,
      },
      security: { failedLogins, suspiciousOpen },
      charts: {
        requests: (apiFacet[0]?.series || []).map((b) => ({
          bucket: b._id,
          total: b.total,
          ok: b.ok,
          failed: b.failed,
          avgDuration: Math.round((b.avgDuration || 0) * 10) / 10,
        })),
        topRoutes: (apiFacet[0]?.topRoutes || []).map((r) => ({
          route: r._id.route,
          method: r._id.method,
          count: r.count,
        })),
        statusDist: (apiFacet[0]?.statusDist || []).map((s) => ({
          classLabel: `${s._id}`,
          count: s.count,
        })),
        newUsers: usersSeries.map((b) => ({ bucket: b._id, count: b.count })),
      },
    };

    overviewCache.set(cacheKey, { at: Date.now(), data });
    if (overviewCache.size > 20) {
      const oldest = [...overviewCache.keys()][0];
      overviewCache.delete(oldest);
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// ---------- Users ----------

const USER_SORTS = {
  createdAt: 'createdAt',
  lastLoginAt: 'lastLoginAt',
  username: 'username',
};

// One list, two shapes: find() takes a space-separated select string and
// aggregate() takes a projection object. Keeping them derived from the same
// array is what stops the two paths of GET /users drifting apart in what they
// return — the aggregate path has no schema to fall back on.
const USER_LIST_FIELDS = [
  'username',
  'globalName',
  'email',
  'emailVerified',
  'discordId',
  'googleId',
  'role',
  'status',
  'createdAt',
  'lastLoginAt',
  'locale',
];
const USER_LIST_PROJECTION = Object.fromEntries(USER_LIST_FIELDS.map((f) => [f, 1]));

async function buildUsersQuery(query) {
  const and = [];
  const q = String(query.q || '').trim();
  if (q) {
    if (validObjectId(q)) {
      // Cast explicitly: this filter is also handed to User.aggregate() below,
      // and $match does NO schema casting — a string _id would silently match
      // nothing there, while find() would have cast it for us.
      and.push({ _id: new mongoose.Types.ObjectId(q) });
    } else if (/^ls-\d{4}-\d+$/i.test(q)) {
      // Order-number search resolves to that order's owner
      const order = await Order.findOne({ orderNumber: q.toUpperCase() }).select('user');
      and.push({ _id: order?.user || null });
    } else if (/^\d{15,21}$/.test(q)) {
      and.push({ discordId: q });
    } else {
      /* Known ceiling, left in deliberately: a case-insensitive unanchored
         regex cannot use an index, so this is a collection scan (confirmed
         with .explain()). At the current scale — tens of users — a scan is
         genuinely the faster plan and any index would just be overhead.

         The fix, when the user table reaches the low tens of thousands and an
         admin notices this search getting slow, is a lowercased shadow field
         (usernameLower/emailLower) written on save and matched with an
         anchored ^prefix regex, which an index CAN serve. Substring search
         would need a text index or Atlas Search instead. Don't build either
         until the numbers ask for it. */
      const rx = new RegExp(escapeRx(q), 'i');
      and.push({ $or: [{ username: rx }, { globalName: rx }, { email: rx }] });
    }
  }
  if (['customer', 'admin'].includes(query.role)) and.push({ role: query.role });
  if (['active', 'suspended', 'blocked'].includes(query.status)) {
    // Legacy rows predate the status field: treat "missing" as active
    and.push(
      query.status === 'active'
        ? { $or: [{ status: 'active' }, { status: { $exists: false } }] }
        : { status: query.status }
    );
  }
  if (query.verified === 'yes') and.push({ emailVerified: true });
  if (query.verified === 'no') and.push({ emailVerified: { $ne: true } });
  if (query.regFrom) {
    const d = new Date(query.regFrom);
    if (!Number.isNaN(d.getTime())) and.push({ createdAt: { $gte: d } });
  }
  if (query.regTo) {
    const d = new Date(query.regTo);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      and.push({ createdAt: { $lte: d } });
    }
  }
  if (query.activeFrom) {
    const d = new Date(query.activeFrom);
    if (!Number.isNaN(d.getTime())) and.push({ lastLoginAt: { $gte: d } });
  }
  if (query.activeTo) {
    const d = new Date(query.activeTo);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      and.push({ lastLoginAt: { $lte: d } });
    }
  }
  return and.length ? { $and: and } : {};
}

/* "له طلبات" and "لديه أحداث أمنية" are JOINs, and a find() filter cannot
   express one — which is why they used to run `Order.distinct('user')` /
   `SecurityEvent.distinct('userId')` over the WHOLE collection and feed the
   result back as a giant $in/$nin.

   That degrades on three fronts at once, none of them related to the 20 rows
   actually being displayed: distinct() scans the entire collection, every
   distinct owner id crosses the wire into Node, and the id array then becomes
   part of the query document — so it grows toward the 16MB BSON limit and
   falls over somewhere in the tens of thousands of customers.

   Expressed as a correlated $lookup instead, the join rides the existing
   { user: 1 } and { userId: 1 } indexes and — thanks to the $limit: 1 in the
   sub-pipeline — stops at the FIRST match per user rather than materializing
   every order they ever placed. Cost now scales with the page, not the table.

   Returns [] when neither filter is active, and that is the point: the route
   keeps its cheaper find() path for every other query. */
function buildUserJoinStages(query) {
  const existence = (from, foreignField, as, mustExist) => [
    {
      $lookup: {
        from,
        localField: '_id',
        foreignField,
        as,
        pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }],
      },
    },
    // `<as>.0` exists ⇔ the lookup found at least one document. Clearer than
    // comparing the array to [] and it reads the same for both directions.
    { $match: { [`${as}.0`]: { $exists: mustExist } } },
  ];

  const stages = [];
  // Collection names come from the models, not from guessing Mongoose's
  // pluralization — $lookup takes a raw collection name and fails silently
  // (empty join, so "no results") if it is wrong.
  if (query.hasOrders === 'yes' || query.hasOrders === 'no') {
    stages.push(
      ...existence(Order.collection.name, 'user', '_hasOrders', query.hasOrders === 'yes')
    );
  }
  if (query.security === 'yes') {
    stages.push(...existence(SecurityEvent.collection.name, 'userId', '_hasEvents', true));
  }
  return stages;
}

router.get('/users', async (req, res, next) => {
  try {
    const page = parsePage(req);
    const limit = parseLimit(req, 20);
    const filter = await buildUsersQuery(req.query);
    const joins = buildUserJoinStages(req.query);
    const sortField = USER_SORTS[req.query.sort] || 'createdAt';
    const sortDir = req.query.dir === 'asc' ? 1 : -1;
    const sort = { [sortField]: sortDir, _id: -1 };
    const skip = (page - 1) * limit;

    // Two paths on purpose. Without a join filter this stays the plain indexed
    // find() + countDocuments() it has always been; only the two existence
    // filters pay for an aggregation. userListView reads plain fields, so it
    // does not care which one produced the rows.
    let users;
    let total;
    if (!joins.length) {
      [users, total] = await Promise.all([
        User.find(filter)
          .select(USER_LIST_FIELDS.join(' '))
          .sort(sort)
          .skip(skip)
          .limit(limit),
        User.countDocuments(filter),
      ]);
    } else {
      // $facet pages and counts in ONE pass over the joined set — running the
      // lookup twice (once to page, once to count) would double its cost.
      const [faceted] = await User.aggregate([
        { $match: filter },
        ...joins,
        {
          $facet: {
            items: [
              { $sort: sort },
              { $skip: skip },
              { $limit: limit },
              { $project: USER_LIST_PROJECTION },
            ],
            total: [{ $count: 'n' }],
          },
        },
      ]);
      users = faceted?.items || [];
      total = faceted?.total?.[0]?.n || 0;
    }

    // Commerce/session/security stats for JUST this page of users — never a
    // whole-collection join.
    const ids = users.map((u) => u._id);
    const now = new Date();
    const [orderStats, sessionStats, eventStats] = ids.length
      ? await Promise.all([
          Order.aggregate([
            { $match: { user: { $in: ids } } },
            {
              $group: {
                _id: '$user',
                ordersCount: { $sum: 1 },
                lastOrderAt: { $max: '$createdAt' },
                totalSpent: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'paid'] },
                          { $ne: ['$status', 'refunded'] },
                        ],
                      },
                      NET_AMOUNT_EXPR,
                      0,
                    ],
                  },
                },
              },
            },
          ]),
          UserSession.aggregate([
            { $match: { user: { $in: ids }, revoked: false, expiresAt: { $gt: now } } },
            { $group: { _id: '$user', count: { $sum: 1 } } },
          ]),
          SecurityEvent.aggregate([
            { $match: { userId: { $in: ids } } },
            { $group: { _id: '$userId', count: { $sum: 1 } } },
          ]),
        ])
      : [[], [], []];

    const orderMap = new Map(orderStats.map((s) => [String(s._id), s]));
    const sessionMap = new Map(sessionStats.map((s) => [String(s._id), s.count]));
    const eventMap = new Map(eventStats.map((s) => [String(s._id), s.count]));
    const full = isFull(req);

    res.json({
      items: users.map((u) =>
        userListView(
          u,
          {
            ...(orderMap.get(String(u._id)) || {}),
            activeSessions: sessionMap.get(String(u._id)) || 0,
            securityEvents: eventMap.get(String(u._id)) || 0,
          },
          full
        )
      ),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    next(err);
  }
});

const validUserId = (req, res, next) => {
  if (!validObjectId(req.params.userId)) {
    return res.status(400).json({ message: 'معرّف المستخدم غير صالح' });
  }
  next();
};

router.get('/users/:userId', validUserId, async (req, res, next) => {
  try {
    const user = await User.findById(req.params.userId).select(
      'username globalName avatar avatarUrl email emailVerified discordId googleId role status statusReason statusChangedAt createdAt updatedAt lastLoginAt lastOrderAt locale preferredCurrency'
    );
    if (!user) return res.status(404).json({ message: 'المستخدم غير موجود' });

    const full = isFull(req);
    const now = new Date();
    const [orders, orderAgg, activeSessions, securityEvents, notes] = await Promise.all([
      Order.find({ user: user._id })
        .select('orderNumber status paymentStatus amount currency createdAt coupon.code')
        .sort({ createdAt: -1 })
        .limit(20),
      Order.aggregate([
        { $match: { user: user._id } },
        {
          $group: {
            _id: null,
            ordersCount: { $sum: 1 },
            lastOrderAt: { $max: '$createdAt' },
            coupons: { $addToSet: '$coupon.code' },
            totalSpent: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $ne: ['$status', 'refunded'] }] },
                  NET_AMOUNT_EXPR,
                  0,
                ],
              },
            },
          },
        },
      ]),
      UserSession.countDocuments({ user: user._id, revoked: false, expiresAt: { $gt: now } }),
      SecurityEvent.countDocuments({ userId: user._id }),
      AdminAuditLog.find({ targetType: 'user', targetId: String(user._id), action: 'ملاحظة إدارية' })
        .select('actorName note timestamp')
        .sort({ timestamp: -1 })
        .limit(20),
    ]);

    const agg = orderAgg[0] || {};
    res.json({
      user: {
        _id: user._id,
        username: user.username,
        globalName: user.globalName,
        avatarUrl: user.avatarUrl,
        email: full ? user.email : maskEmail(user.email),
        emailVerified: user.emailVerified,
        discordId: user.discordId || '',
        hasGoogle: !!user.googleId,
        role: user.role,
        status: user.status || 'active',
        statusReason: user.statusReason || '',
        statusChangedAt: user.statusChangedAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastLoginAt: user.lastLoginAt,
        locale: user.locale,
        preferredCurrency: user.preferredCurrency,
        isAdminUser: isAdminUser(user),
      },
      commerce: {
        ordersCount: agg.ordersCount || 0,
        totalSpent: Math.round((agg.totalSpent || 0) * 100) / 100,
        lastOrderAt: agg.lastOrderAt || null,
        coupons: (agg.coupons || []).filter(Boolean),
        orders,
      },
      activity: { activeSessions, securityEvents },
      notes,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users/:userId/activity', validUserId, async (req, res, next) => {
  try {
    const full = isFull(req);
    const [requests, sessions] = await Promise.all([
      ApiRequestLog.find({ userId: req.params.userId })
        .select('-bodyPreview -queryPreview -metadata')
        .sort({ timestamp: -1 })
        .limit(50),
      UserSession.find({ user: req.params.userId }).sort({ createdAt: -1 }).limit(20),
    ]);
    // Recent IPs/devices come from the login sessions (deduplicated)
    const ips = [...new Set(sessions.map((s) => s.ip).filter(Boolean))].slice(0, 10);
    const agents = [...new Set(sessions.map((s) => s.userAgent).filter(Boolean))].slice(0, 10);
    res.json({
      requests: requests.map((r) => requestView(r, full)),
      logins: sessions.map((s) => sessionView(s, full)),
      ips: full ? ips : ips.map(maskIp),
      userAgents: agents,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users/:userId/sessions', validUserId, async (req, res, next) => {
  try {
    const sessions = await UserSession.find({ user: req.params.userId })
      .sort({ lastSeenAt: -1 })
      .limit(50);
    res.json(sessions.map((s) => sessionView(s, isFull(req))));
  } catch (err) {
    next(err);
  }
});

// Shared guard for user mutations: reason mandatory, no self-moderation, and
// admin accounts are shielded — their power comes from the Discord role, so
// moderation must go through removing that role first, not through a rival
// admin clicking "حظر".
async function loadModerationTarget(req, res, { protectAdmins = true } = {}) {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    res.status(400).json({ message: 'يجب كتابة سبب واضح لهذا الإجراء' });
    return null;
  }
  const target = await User.findById(req.params.userId);
  if (!target) {
    res.status(404).json({ message: 'المستخدم غير موجود' });
    return null;
  }
  if (req.adminUserId && String(target._id) === String(req.adminUserId)) {
    res.status(400).json({ message: 'لا يمكنك تنفيذ هذا الإجراء على حسابك الشخصي' });
    return null;
  }
  if (protectAdmins && isAdminUser(target)) {
    res.status(403).json({
      message: 'لا يمكن تعديل حساب إداري من هنا — أزل رتبة الإدارة في Discord أولاً',
    });
    return null;
  }
  return { target, reason };
}

// PATCH /users/:userId/status — suspend / reactivate / block / unblock
router.patch('/users/:userId/status', requireSuperAdmin, validUserId, async (req, res, next) => {
  try {
    const status = String(req.body?.status || '');
    if (!['active', 'suspended', 'blocked'].includes(status)) {
      return res.status(400).json({ message: 'حالة غير صالحة' });
    }
    const loaded = await loadModerationTarget(req, res);
    if (!loaded) return;
    const { target, reason } = loaded;
    const before = { status: target.status || 'active', statusReason: target.statusReason };
    const statusReason = status === 'active' ? '' : reason;

    /* Single atomic transition with a guarding filter (the concurrency rule in
       the project notes), not the read-then-write this used to be. loadModerationTarget
       reads the account to validate it, and the write must not assume nothing
       moved in between: two super-admins acting on the same account at once
       would otherwise both "succeed", the later save silently overwriting the
       earlier decision while BOTH audit rows claim a before-state that only one
       of them actually saw. The filter pins the status we validated against, so
       exactly one wins and the loser is told to look again.

       Legacy rows predate the status field, so "active" must also match a row
       where it is missing — same rule as the list filter in buildUsersQuery. */
    const guard =
      before.status === 'active'
        ? { $or: [{ status: 'active' }, { status: { $exists: false } }] }
        : { status: before.status };
    const claimed = await User.updateOne(
      { _id: target._id, ...guard },
      { $set: { status, statusReason, statusChangedAt: new Date() } }
    );
    if (!claimed.matchedCount) {
      return res.status(409).json({
        message: 'تغيّرت حالة هذا الحساب من مكان آخر — حدّث الصفحة وراجع الحالة قبل إعادة المحاولة',
      });
    }
    // Keep the in-memory doc in step with what we just wrote, so the response
    // and the audit entry below report the new state rather than the stale one.
    target.status = status;
    target.statusReason = statusReason;

    let revokedCount = 0;
    if (status !== 'active') {
      // A suspended/blocked account must not keep riding its open sessions
      revokedCount = await revokeAllSessionsForUser(target._id, 'moderation');
    }

    res.json({
      message:
        status === 'active'
          ? 'تم إعادة تفعيل الحساب'
          : status === 'suspended'
            ? 'تم إيقاف الحساب مؤقتاً'
            : 'تم حظر الحساب',
      user: { _id: target._id, status: target.status, statusReason: target.statusReason },
      revokedSessions: revokedCount,
    });

    auditAdmin(req, {
      action:
        status === 'active' ? 'إعادة تفعيل حساب' : status === 'suspended' ? 'إيقاف حساب مؤقتاً' : 'حظر حساب',
      entity: 'user',
      entityType: 'user',
      entityLabel: target.globalName || target.username || String(target._id),
      entityId: target._id,
      before,
      after: { status: target.status, statusReason: target.statusReason },
      reason,
    });
    recordSecurityEvent({
      type: 'account_status_changed',
      severity: 'high',
      userId: target._id,
      ip: req.ip || '',
      route: 'PATCH /api/admin/monitoring/users/:userId/status',
      requestId: req.requestId,
      description: `تغيير حالة حساب إلى ${status}`,
      forwardToDiscord: false, // the audit line above already reaches Discord
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// PATCH /users/:userId/role — customer ⇄ admin (DB role only; real panel
// power is the Discord role, see middleware/auth.js)
router.patch('/users/:userId/role', requireSuperAdmin, validUserId, async (req, res, next) => {
  try {
    const role = String(req.body?.role || '');
    if (!['customer', 'admin'].includes(role)) {
      return res.status(400).json({ message: 'رتبة غير صالحة' });
    }
    const loaded = await loadModerationTarget(req, res, { protectAdmins: false });
    if (!loaded) return;
    const { target, reason } = loaded;

    // The ADMIN_DISCORD_IDS break-glass list is the recovery floor — it must
    // never be demotable from the panel (the "final super admin" rule).
    if (role === 'customer' && adminDiscordIds().includes(target.discordId)) {
      return res.status(403).json({
        message: 'هذا الحساب ضمن قائمة الطوارئ (ADMIN_DISCORD_IDS) — عدّل المتغير في الخادم أولاً',
      });
    }
    if (target.role === role) {
      return res.status(400).json({ message: 'المستخدم يحمل هذه الرتبة بالفعل' });
    }

    const before = { role: target.role };
    // Same single-atomic-transition rule as the status route above: the row must
    // still hold the role we just read and validated, so a concurrent promotion
    // and demotion cannot both report success with contradictory audit trails.
    const claimed = await User.updateOne(
      { _id: target._id, role: before.role },
      { $set: { role } }
    );
    if (!claimed.matchedCount) {
      return res.status(409).json({
        message: 'تغيّرت رتبة هذا الحساب من مكان آخر — حدّث الصفحة وراجع الرتبة قبل إعادة المحاولة',
      });
    }
    target.role = role;

    res.json({ message: 'تم تحديث الرتبة', user: { _id: target._id, role: target.role } });

    auditAdmin(req, {
      action: role === 'admin' ? 'ترقية إلى admin (قاعدة البيانات)' : 'تخفيض إلى customer',
      entity: 'user',
      entityType: 'user',
      entityLabel: target.globalName || target.username || String(target._id),
      entityId: target._id,
      before,
      after: { role },
      reason,
    });
    recordSecurityEvent({
      type: 'role_changed',
      severity: 'high',
      userId: target._id,
      ip: req.ip || '',
      route: 'PATCH /api/admin/monitoring/users/:userId/role',
      requestId: req.requestId,
      description: `تغيير رتبة قاعدة البيانات إلى ${role}`,
      forwardToDiscord: false,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// POST /users/:userId/revoke-sessions — kill every open session (tokenVersion
// bump + session records), e.g. after a suspected account takeover.
router.post('/users/:userId/revoke-sessions', requireSuperAdmin, validUserId, async (req, res, next) => {
  try {
    const loaded = await loadModerationTarget(req, res, { protectAdmins: false });
    if (!loaded) return;
    const { target, reason } = loaded;
    const actor = await adminActor(req);
    const revokedCount = await revokeAllSessionsForUser(target._id, actor.name);
    res.json({ message: 'تم إنهاء جميع الجلسات', revokedSessions: revokedCount });

    auditAdmin(req, {
      action: 'إنهاء جميع جلسات مستخدم',
      entity: 'user',
      entityType: 'user',
      entityLabel: target.globalName || target.username || String(target._id),
      entityId: target._id,
      reason,
      note: `عدد الجلسات المنهاة: ${revokedCount}`,
    });
    recordSecurityEvent({
      type: 'sessions_revoked',
      severity: 'medium',
      userId: target._id,
      ip: req.ip || '',
      route: 'POST /api/admin/monitoring/users/:userId/revoke-sessions',
      requestId: req.requestId,
      description: `إنهاء جميع الجلسات (${revokedCount})`,
      forwardToDiscord: false,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// POST /users/:userId/note — internal note (admins + managers). Stored as an
// immutable audit row, so notes can never be silently edited or deleted.
router.post('/users/:userId/note', validUserId, async (req, res, next) => {
  try {
    const note = String(req.body?.note || '').trim();
    if (note.length < 2 || note.length > 500) {
      return res.status(400).json({ message: 'الملاحظة يجب أن تكون بين حرفين و500 حرف' });
    }
    const target = await User.findById(req.params.userId).select('username globalName');
    if (!target) return res.status(404).json({ message: 'المستخدم غير موجود' });

    await auditAdmin(req, {
      action: 'ملاحظة إدارية',
      entity: 'user',
      entityType: 'user',
      entityLabel: target.globalName || target.username || String(target._id),
      entityId: target._id,
      note,
    });
    res.status(201).json({ message: 'تمت إضافة الملاحظة' });
  } catch (err) {
    next(err);
  }
});

// ---------- API request log ----------

router.get('/requests', async (req, res, next) => {
  try {
    const range = resolveRange(req.query, '24h');
    if (!range) return res.status(400).json({ message: 'نطاق زمني غير صالح' });
    const page = parsePage(req);
    const limit = parseLimit(req, 25);
    const full = isFull(req);

    const and = [{ timestamp: { $gte: range.from, $lte: range.to } }];
    const method = String(req.query.method || '').toUpperCase();
    if (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) and.push({ method });
    if (req.query.route) and.push({ route: new RegExp(escapeRx(req.query.route), 'i') });
    const status = Math.trunc(Number(req.query.status));
    if (status >= 100 && status < 600) and.push({ statusCode: status });
    if (['2xx', '3xx', '4xx', '5xx'].includes(req.query.statusClass)) {
      const base = Number(req.query.statusClass[0]) * 100;
      and.push({ statusCode: { $gte: base, $lt: base + 100 } });
    }
    if (req.query.success === 'yes') and.push({ statusCode: { $lt: 400 } });
    if (req.query.success === 'no') and.push({ statusCode: { $gte: 400 } });
    const minMs = Number(req.query.minMs);
    const maxMs = Number(req.query.maxMs);
    if (Number.isFinite(minMs) && minMs > 0) and.push({ durationMs: { $gte: minMs } });
    if (Number.isFinite(maxMs) && maxMs > 0) and.push({ durationMs: { $lte: maxMs } });
    if (req.query.requestId) and.push({ requestId: String(req.query.requestId).slice(0, 64) });
    if (req.query.rateLimited === 'yes') and.push({ rateLimited: true });
    if (['store', 'admin', 'webhook'].includes(req.query.source)) and.push({ source: req.query.source });
    if (req.query.auth === 'yes') and.push({ userId: { $ne: null } });
    if (req.query.auth === 'no') and.push({ userId: null });
    const userQ = String(req.query.user || '').trim();
    if (userQ) {
      if (validObjectId(userQ)) {
        and.push({ userId: userQ });
      } else {
        const owner = await User.findOne({ email: userQ.toLowerCase() }).select('_id');
        and.push({ userId: owner?._id || null });
      }
    }
    // Filtering by exact IP reveals per-IP behavior → super admin only;
    // managers see masked IPs and cannot query by them.
    if (req.query.ip && full) and.push({ ip: String(req.query.ip).slice(0, 64) });

    const filter = { $and: and };
    const [items, total] = await Promise.all([
      ApiRequestLog.find(filter)
        .select('-bodyPreview -queryPreview -metadata')
        .populate('userId', 'username globalName email')
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      ApiRequestLog.countDocuments(filter),
    ]);

    res.json({
      items: items.map((r) => requestView(r, full)),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      clamped: !!range.clamped,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/requests/:requestId', async (req, res, next) => {
  try {
    const requestId = String(req.params.requestId || '').slice(0, 64);
    const log = await ApiRequestLog.findOne({ requestId }).populate(
      'userId',
      'username globalName email'
    );
    if (!log) return res.status(404).json({ message: 'السجل غير موجود' });
    const related = await SecurityEvent.find({ requestId }).sort({ timestamp: -1 }).limit(10);
    const full = isFull(req);
    res.json({
      request: requestView(log, full, { withPreviews: true }),
      securityEvents: related.map((e) => securityEventView(e, full)),
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Security events ----------

// The list filter and the bulk-review filter are built by ONE function so
// "review everything I am looking at" can never drift from what the list
// showed. Returns null on an invalid time window.
function securityEventFilter(query) {
  const range = resolveRange(query, '30d');
  if (!range) return null;
  const and = [{ timestamp: { $gte: range.from, $lte: range.to } }];
  if (SECURITY_SEVERITIES.includes(query.severity)) and.push({ severity: query.severity });
  if (query.type) and.push({ type: String(query.type).slice(0, 60) });
  if (query.reviewed === 'yes') and.push({ reviewed: true });
  if (query.reviewed === 'no') and.push({ reviewed: false });
  if (query.user && validObjectId(query.user)) and.push({ userId: query.user });
  if (query.requestId) and.push({ requestId: String(query.requestId).slice(0, 64) });
  return { $and: and };
}

router.get('/security-events', async (req, res, next) => {
  try {
    const filter = securityEventFilter(req.query);
    if (!filter) return res.status(400).json({ message: 'نطاق زمني غير صالح' });
    const page = parsePage(req);
    const limit = parseLimit(req, 25);
    const full = isFull(req);
    const [items, total, openCount] = await Promise.all([
      SecurityEvent.find(filter)
        .populate('userId', 'username globalName email')
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      SecurityEvent.countDocuments(filter),
      SecurityEvent.countDocuments({ reviewed: false, severity: { $in: ['medium', 'high', 'critical'] } }),
    ]);

    res.json({
      items: items.map((e) => securityEventView(e, full)),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      openCount,
    });
  } catch (err) {
    next(err);
  }
});

// POST /security-events/review-all — mark every OPEN event matching the
// caller's current list filters (same keys the GET accepts, sent in the
// body) as reviewed, in one atomic updateMany. Super-admin only: it is the
// one action here that can silence hundreds of incidents at once, and a
// wrongly-reviewed event stays out of the "بانتظار المراجعة" working view
// forever (no bulk undo by design — reopen individually). The `reviewed:
// false` guard means already-reviewed events keep their original reviewer
// and time even if the caller's filter did not exclude them.
router.post('/security-events/review-all', requireSuperAdmin, async (req, res, next) => {
  try {
    const filter = securityEventFilter(req.body || {});
    if (!filter) return res.status(400).json({ message: 'نطاق زمني غير صالح' });
    filter.$and.push({ reviewed: false });

    const actor = await adminActor(req);
    const now = new Date();
    const result = await SecurityEvent.updateMany(filter, {
      $set: { reviewed: true, reviewedBy: actor.name, reviewedAt: now },
    });
    const count = result.modifiedCount || 0;
    res.json({ reviewed: count });

    if (count > 0) {
      const scope = [
        req.body?.severity && `الخطورة: ${req.body.severity}`,
        req.body?.type && `النوع: ${req.body.type}`,
        req.body?.from || req.body?.to
          ? `من ${req.body.from || '—'} إلى ${req.body.to || '—'}`
          : `النطاق: ${req.body?.range || '30d'}`,
      ]
        .filter(Boolean)
        .join(' · ');
      auditAdmin(req, {
        action: 'مراجعة جماعية لأحداث أمنية',
        entityType: 'securityEvent',
        entityLabel: `${count} حدث`,
        note: `تم تعليم ${count} حدث كمُراجَع (${scope})`,
      });
    }
  } catch (err) {
    next(err);
  }
});

// PATCH /security-events/:id — review state + internal note
router.patch('/security-events/:id', async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الحدث غير صالح' });
    }
    const event = await SecurityEvent.findById(req.params.id);
    if (!event) return res.status(404).json({ message: 'الحدث غير موجود' });

    const actor = await adminActor(req);
    if (typeof req.body?.reviewed === 'boolean') {
      event.reviewed = req.body.reviewed;
      event.reviewedBy = req.body.reviewed ? actor.name : '';
      event.reviewedAt = req.body.reviewed ? new Date() : null;
    }
    if (typeof req.body?.internalNote === 'string') {
      event.internalNote = req.body.internalNote.slice(0, 500);
    }
    await event.save();
    res.json(securityEventView(event, isFull(req)));

    auditAdmin(req, {
      action: event.reviewed ? 'مراجعة حدث أمني' : 'إعادة فتح حدث أمني',
      entityType: 'securityEvent',
      entityLabel: event.type,
      entityId: event._id,
      note: event.internalNote || undefined,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Sessions ----------

router.get('/sessions', async (req, res, next) => {
  try {
    const page = parsePage(req);
    const limit = parseLimit(req, 25);
    const and = [];
    if (req.query.status === 'active') {
      and.push({ revoked: false, expiresAt: { $gt: new Date() } });
    } else if (req.query.status === 'revoked') {
      and.push({ revoked: true });
    } else if (req.query.status === 'expired') {
      and.push({ revoked: false, expiresAt: { $lte: new Date() } });
    }
    if (req.query.user && validObjectId(req.query.user)) and.push({ user: req.query.user });
    if (['user', 'admin'].includes(req.query.userType)) and.push({ userType: req.query.userType });

    const filter = and.length ? { $and: and } : {};
    const [sessions, total] = await Promise.all([
      UserSession.find(filter)
        .populate('user', 'username globalName email')
        .sort({ lastSeenAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      UserSession.countDocuments(filter),
    ]);
    res.json({
      items: sessions.map((s) => sessionView(s, isFull(req))),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /sessions/:id — revoke one session
router.delete('/sessions/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    if (!validObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الجلسة غير صالح' });
    }
    const reason = String(req.body?.reason || req.query.reason || '').trim();
    if (reason.length < 3) {
      return res.status(400).json({ message: 'يجب كتابة سبب واضح لهذا الإجراء' });
    }
    const actor = await adminActor(req);
    const session = await revokeSessionById(req.params.id, actor.name);
    if (!session) return res.status(404).json({ message: 'الجلسة غير موجودة' });

    res.json({ message: 'تم إنهاء الجلسة', session: sessionView(session, isFull(req)) });

    auditAdmin(req, {
      action: 'إنهاء جلسة واحدة',
      entityType: 'session',
      entityLabel: sessionFingerprint(session.sidHash),
      entityId: session._id,
      reason,
    });
  } catch (err) {
    next(err);
  }
});

// ---------- System health ----------

router.get('/system-health', async (req, res, next) => {
  try {
    const dbConnected = mongoose.connection.readyState === 1;
    const base = {
      api: 'ok',
      dbConnected,
      uptimeSec: Math.round(process.uptime()),
      botReady: botReady(),
      stripeEnabled,
      loggingEnabled: API_LOGGING_ENABLED,
    };
    if (!isFull(req)) return res.json(base);

    // Super-admin extras. Numbers only — never paths, env values or configs.
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
    const quarterAgo = new Date(Date.now() - 15 * 60 * 1000);
    const [reqLast5, perf, lastStripeOrder, settings, logStats] = await Promise.all([
      ApiRequestLog.countDocuments({ timestamp: { $gte: fiveMinAgo } }),
      ApiRequestLog.aggregate([
        { $match: { timestamp: { $gte: quarterAgo } } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            failed: { $sum: { $cond: [{ $gte: ['$statusCode', 500] }, 1, 0] } },
            avgDuration: { $avg: '$durationMs' },
          },
        },
      ]),
      Order.findOne({ stripeLastEventAt: { $ne: null } })
        .select('stripeLastEventAt stripeLastEventType orderNumber')
        .sort({ stripeLastEventAt: -1 }),
      SiteSettings.getSingleton().catch(() => null),
      Promise.all(
        [
          ['apiRequests', ApiRequestLog],
          ['securityEvents', SecurityEvent],
          ['auditLogs', AdminAuditLog],
          ['sessions', UserSession],
        ].map(async ([key, Model]) => {
          const [count, newest] = await Promise.all([
            Model.estimatedDocumentCount(),
            Model.findOne().sort({ _id: -1 }).select('_id'),
          ]);
          return { key, count, newestAt: newest?._id?.getTimestamp?.() || null };
        })
      ),
    ]);

    const memory = process.memoryUsage();
    let disk = null;
    try {
      // fs.statfs: Node 18.15+. Best-effort; some platforms lack it.
      const stat = await fs.statfs('/');
      disk = {
        totalBytes: stat.blocks * stat.bsize,
        freeBytes: stat.bavail * stat.bsize,
      };
    } catch {
      disk = null;
    }

    const p = perf[0] || {};
    res.json({
      ...base,
      node: process.version,
      pm2: {
        instance: process.env.NODE_APP_INSTANCE || '',
        pmId: process.env.pm_id || '',
      },
      memory: {
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
      },
      cpu: { cores: os.cpus().length, loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100) },
      disk,
      traffic: {
        requestsPerMinute: Math.round((reqLast5 / 5) * 10) / 10,
        avgDurationMs15m: Math.round((p.avgDuration || 0) * 10) / 10,
        errorRate15m: p.total ? Math.round(((p.failed || 0) / p.total) * 1000) / 10 : 0,
        sampled: API_LOG_SUCCESS_SAMPLE_RATE < 1,
      },
      stripe: {
        lastWebhookAt: lastStripeOrder?.stripeLastEventAt || null,
        lastWebhookType: lastStripeOrder?.stripeLastEventType || '',
        lastWebhookOrder: lastStripeOrder?.orderNumber || '',
      },
      maintenanceMode: !!settings?.maintenanceMode,
      logs: Object.fromEntries(logStats.map((s) => [s.key, { count: s.count, newestAt: s.newestAt }])),
    });
  } catch (err) {
    next(err);
  }
});

// ---------- Audit trail (super admin only, read-only) ----------

router.get('/audit-logs', requireSuperAdmin, async (req, res, next) => {
  try {
    const range = resolveRange(req.query, '30d');
    if (!range) return res.status(400).json({ message: 'نطاق زمني غير صالح' });
    const page = parsePage(req);
    const limit = parseLimit(req, 25);

    const and = [{ timestamp: { $gte: range.from, $lte: range.to } }];
    if (req.query.action) and.push({ action: new RegExp(escapeRx(req.query.action), 'i') });
    if (req.query.actor) and.push({ actorName: new RegExp(escapeRx(req.query.actor), 'i') });
    if (req.query.targetType) and.push({ targetType: String(req.query.targetType).slice(0, 60) });
    if (req.query.targetId) and.push({ targetId: String(req.query.targetId).slice(0, 100) });

    const filter = { $and: and };
    const [items, total] = await Promise.all([
      AdminAuditLog.find(filter)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      AdminAuditLog.countDocuments(filter),
    ]);
    res.json({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    next(err);
  }
});

export default router;
