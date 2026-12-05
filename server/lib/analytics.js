/* Pure date-bucketing helpers behind GET /api/admin/analytics.

   Everything here is deterministic and I/O-free so it can be unit-tested
   without a database — the aggregation pipelines in routes/admin.js hold no
   interesting logic of their own, they just $group by the same bucket key
   these functions produce.

   Three rules the whole module exists to enforce:

   1. Window edges are snapped to the START of a bucket in the configured
      timezone. Subtracting raw milliseconds instead would put `from` at
      "the same clock time N days ago", which clips the first bucket: the
      $match would exclude that day's early hours and the chart would open on
      an under-counted bar every single time.

   2. Series are DENSE. Mongo returns only buckets that had documents, so a
      quiet Tuesday is simply absent. Charting the raw rows would silently
      compress the x-axis and draw a wrong trend. zipSeries() fills the gaps
      with zeros against the canonical key list.

   3. The previous period is the same number of buckets immediately before the
      current one, ending exactly where it starts (prevTo === from), so
      "+12%" compares like with like and no order is counted in both windows.

   Bucket keys are plain strings ('2026-07-29', '2026-07') formatted in the
   configured timezone — matching $dateToString with the same timezone, which
   is used instead of $dateTrunc so the endpoint works on MongoDB 4.x. */

export const RANGES = ['7d', '30d', '12m'];
export const DEFAULT_RANGE = '30d';

const DAY_MS = 24 * 60 * 60 * 1000;

/* ---------- timezone primitives ----------

   Intl is the only way to get the civil date/time in an arbitrary IANA zone
   without shipping a tz database, so both helpers below go through it. */

/* Civil calendar fields of `date` as seen in `tz`. en-CA yields ISO-shaped
   zero-padded values. */
function civilParts(date, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')) };
}

/* How far `tz` is from UTC at a given instant, in milliseconds. */
function tzOffsetMs(date, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const p = {};
  for (const { type, value } of parts) p[type] = value;
  // hour12:false can render midnight as '24' in some ICU versions
  const hour = p.hour === '24' ? 0 : Number(p.hour);
  const asUTC = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    hour,
    Number(p.minute),
    Number(p.second)
  );
  return asUTC - date.getTime();
}

/* The instant at which civil date y-m-d begins in `tz`. Month/day values
   outside their natural range roll over exactly like Date.UTC (month 0 = the
   previous December), which is what makes the "N months back" arithmetic
   below a one-liner. Two passes converge when the naive guess lands on the
   far side of a DST transition. */
function zonedInstant(y, m, d, tz) {
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffsetMs(new Date(guess), tz);
  t = guess - tzOffsetMs(new Date(t), tz);
  return new Date(t);
}

/* Start of the bucket containing `date`, in `tz`. */
function bucketStart(date, bucket, tz) {
  const { year, month, day } = civilParts(date, tz);
  return bucket === 'month' ? zonedInstant(year, month, 1, tz) : zonedInstant(year, month, day, tz);
}

/* ---------- public API ---------- */

export function bucketKey(date, bucket, tz = 'UTC') {
  const { year, month, day } = civilParts(date, tz);
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  if (bucket === 'month') return `${yyyy}-${mm}`;
  return `${yyyy}-${mm}-${String(day).padStart(2, '0')}`;
}

/* Window + bucket description for a range token.

   `now` is injectable so tests are not clock-dependent. `to` is `now` — the
   current bucket is deliberately included while still partial, so the chart
   always ends on "today" rather than yesterday. */
export function rangeSpec(range, now = new Date(), tz = 'UTC') {
  if (!RANGES.includes(range)) return null;
  const to = new Date(now);
  const { year, month, day } = civilParts(to, tz);

  if (range === '12m') {
    const points = 12;
    const from = zonedInstant(year, month - (points - 1), 1, tz);
    const prevFrom = zonedInstant(year, month - (2 * points - 1), 1, tz);
    return {
      range,
      from,
      to,
      prevFrom,
      prevTo: from,
      bucket: 'month',
      format: '%Y-%m',
      points,
      tz,
    };
  }

  const points = range === '7d' ? 7 : 30;
  const from = zonedInstant(year, month, day - (points - 1), tz);
  const prevFrom = zonedInstant(year, month, day - (2 * points - 1), tz);
  return { range, from, to, prevFrom, prevTo: from, bucket: 'day', format: '%Y-%m-%d', points, tz };
}

/* The ordered, gap-free list of bucket keys covering [from, to]. */
export function bucketKeys(from, to, bucket, tz = 'UTC') {
  const keys = [];
  if (!(from instanceof Date) || !(to instanceof Date) || from > to) return keys;

  if (bucket === 'month') {
    const start = civilParts(from, tz);
    const end = civilParts(to, tz);
    let y = start.year;
    let m = start.month;
    while (y < end.year || (y === end.year && m <= end.month)) {
      keys.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return keys;
  }

  /* Step day by day from the start of `from`'s bucket. Adding 26h and
     re-snapping (rather than adding exactly 24h) survives DST shifts in both
     directions: a 23-hour day still advances, a 25-hour day does not skip. */
  const endKey = bucketKey(to, 'day', tz);
  let cursor = bucketStart(from, 'day', tz);
  // Hard cap: no legitimate range exceeds a few years of daily buckets, and a
  // malformed tz must not spin forever.
  for (let i = 0; i < 4000; i += 1) {
    const key = bucketKey(cursor, 'day', tz);
    keys.push(key);
    if (key === endKey) break;
    cursor = bucketStart(new Date(cursor.getTime() + DAY_MS + 2 * 60 * 60 * 1000), 'day', tz);
    if (cursor > to) break;
  }
  return keys;
}

/* Dense series from sparse aggregation rows.

   `rows` are Mongo's `{ _id: '<bucket key>', ... }` documents; `fields` names
   the numeric fields to carry over. Every key gets an entry, missing ones
   zero-filled. Rows whose key is outside `keys` are dropped (they cannot be
   plotted on this axis). */
export function zipSeries(rows = [], keys = [], fields = []) {
  const byKey = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && row._id != null) byKey.set(String(row._id), row);
  }
  return keys.map((key) => {
    const row = byKey.get(key);
    const point = { key };
    for (const field of fields) {
      const value = Number(row?.[field]);
      point[field] = Number.isFinite(value) ? value : 0;
    }
    return point;
  });
}

/* Percentage change, or null when there is no baseline to compare against.

   null (rendered as "—") rather than Infinity or a bogus +100%: going from no
   sales to some sales is not a percentage, and showing one invites the admin
   to read noise as a trend. */
export function deltaPct(current, previous) {
  const cur = Number(current);
  const prev = Number(previous);
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/* Collapses a single-document $group result into plain numbers, so callers
   never sprinkle `agg[0]?.x || 0` at every use site. */
export function totalsFrom(agg = [], fields = []) {
  const doc = Array.isArray(agg) ? agg[0] : null;
  const out = {};
  for (const field of fields) {
    const value = Number(doc?.[field]);
    out[field] = Number.isFinite(value) ? value : 0;
  }
  return out;
}

/* Average order value — guarded so an empty period is 0, not NaN. */
export function averageOrderValue(netRevenue, paidOrders) {
  const count = Number(paidOrders);
  if (!Number.isFinite(count) || count <= 0) return 0;
  const net = Number(netRevenue);
  return Number.isFinite(net) ? net / count : 0;
}

/* Share of created orders that reached a verified payment, as a percentage. */
export function conversionRate(paidOrders, totalOrders) {
  const total = Number(totalOrders);
  if (!Number.isFinite(total) || total <= 0) return 0;
  const paid = Number(paidOrders);
  return Number.isFinite(paid) ? (paid / total) * 100 : 0;
}
