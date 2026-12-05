// Pure analytics helper tests (lib/analytics.js) — no database, no clock
// dependency (`now` is injected everywhere).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGES,
  DEFAULT_RANGE,
  bucketKey,
  rangeSpec,
  bucketKeys,
  zipSeries,
  deltaPct,
  totalsFrom,
  averageOrderValue,
  conversionRate,
} from '../lib/analytics.js';

const AT = (iso) => new Date(iso);

// ---------- rangeSpec ----------

test('only the three documented ranges are accepted', () => {
  assert.deepEqual(RANGES, ['7d', '30d', '12m']);
  assert.equal(DEFAULT_RANGE, '30d');
  for (const range of RANGES) assert.ok(rangeSpec(range, AT('2026-07-29T12:00:00Z')));
  for (const bad of ['', '1d', '90d', '12M', 'all', null, undefined]) {
    assert.equal(rangeSpec(bad, AT('2026-07-29T12:00:00Z')), null, String(bad));
  }
});

test('7d spans seven day-buckets ending today', () => {
  const spec = rangeSpec('7d', AT('2026-07-29T12:00:00Z'));
  assert.equal(spec.bucket, 'day');
  assert.equal(spec.format, '%Y-%m-%d');
  assert.equal(spec.points, 7);
  assert.equal(bucketKey(spec.from, 'day'), '2026-07-23');
  assert.equal(bucketKey(spec.to, 'day'), '2026-07-29');
});

test('30d spans thirty day-buckets ending today', () => {
  const spec = rangeSpec('30d', AT('2026-07-29T12:00:00Z'));
  assert.equal(spec.points, 30);
  assert.equal(bucketKey(spec.from, 'day'), '2026-06-30');
  assert.equal(bucketKey(spec.to, 'day'), '2026-07-29');
});

test('12m spans twelve month-buckets ending this month', () => {
  const spec = rangeSpec('12m', AT('2026-07-29T12:00:00Z'));
  assert.equal(spec.bucket, 'month');
  assert.equal(spec.format, '%Y-%m');
  assert.equal(spec.points, 12);
  assert.equal(bucketKey(spec.from, 'month'), '2025-08');
  assert.equal(bucketKey(spec.to, 'month'), '2026-07');
});

test('the previous window holds the same bucket count, immediately before the current one', () => {
  // The meaningful invariant is bucket parity + exact adjacency, not equal
  // millisecond spans: the current window ends mid-bucket (at `now`) by
  // design, so its raw duration is always shorter than a whole period.
  for (const range of RANGES) {
    const spec = rangeSpec(range, AT('2026-07-29T12:00:00Z'));
    assert.equal(+spec.prevTo, +spec.from, `${range}: windows must touch exactly`);

    const current = bucketKeys(spec.from, spec.to, spec.bucket, spec.tz);
    // prevTo is the first instant of the current window, so step back 1ms to
    // stay inside the previous one
    const previous = bucketKeys(
      spec.prevFrom,
      new Date(spec.prevTo.getTime() - 1),
      spec.bucket,
      spec.tz
    );
    assert.equal(current.length, spec.points, `${range}: current has ${current.length} buckets`);
    assert.equal(previous.length, spec.points, `${range}: previous has ${previous.length} buckets`);

    // No bucket may appear in both windows, or an order gets counted twice
    const overlap = current.filter((k) => previous.includes(k));
    assert.deepEqual(overlap, [], `${range}: windows overlap on ${overlap.join()}`);
  }
});

test('window edges are snapped to the start of a bucket, not to "same time N days ago"', () => {
  // Clipping here would silently under-count the first bar of every chart.
  const spec = rangeSpec('7d', AT('2026-07-29T15:45:00Z'), 'UTC');
  assert.equal(spec.from.toISOString(), '2026-07-23T00:00:00.000Z');
  assert.equal(spec.prevFrom.toISOString(), '2026-07-16T00:00:00.000Z');

  const monthly = rangeSpec('12m', AT('2026-07-29T15:45:00Z'), 'UTC');
  assert.equal(monthly.from.toISOString(), '2025-08-01T00:00:00.000Z');
  assert.equal(monthly.prevFrom.toISOString(), '2024-08-01T00:00:00.000Z');
});

test('window edges are snapped in the requested timezone, not UTC', () => {
  // Riyadh is UTC+3, so its midnight is 21:00 UTC the previous day
  const spec = rangeSpec('7d', AT('2026-07-29T15:45:00Z'), 'Asia/Riyadh');
  assert.equal(spec.from.toISOString(), '2026-07-22T21:00:00.000Z');
  assert.equal(bucketKey(spec.from, 'day', 'Asia/Riyadh'), '2026-07-23');
});

test('12m crosses the year boundary correctly', () => {
  const spec = rangeSpec('12m', AT('2026-02-14T00:00:00Z'));
  assert.equal(bucketKey(spec.from, 'month'), '2025-03');
  assert.equal(bucketKey(spec.prevFrom, 'month'), '2024-03');
});

// ---------- bucketKey / timezone ----------

test('bucket keys are formatted in the requested timezone', () => {
  // 22:30 UTC on the 28th is already the 29th in Riyadh (UTC+3)
  const late = AT('2026-07-28T22:30:00Z');
  assert.equal(bucketKey(late, 'day', 'UTC'), '2026-07-28');
  assert.equal(bucketKey(late, 'day', 'Asia/Riyadh'), '2026-07-29');
  assert.equal(bucketKey(late, 'month', 'UTC'), '2026-07');
});

// ---------- bucketKeys ----------

test('day keys are contiguous, ordered and gap-free', () => {
  const keys = bucketKeys(AT('2026-07-23T12:00:00Z'), AT('2026-07-29T12:00:00Z'), 'day');
  assert.deepEqual(keys, [
    '2026-07-23',
    '2026-07-24',
    '2026-07-25',
    '2026-07-26',
    '2026-07-27',
    '2026-07-28',
    '2026-07-29',
  ]);
});

test('day keys span a month boundary', () => {
  const keys = bucketKeys(AT('2026-01-30T00:00:00Z'), AT('2026-02-02T00:00:00Z'), 'day');
  assert.deepEqual(keys, ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
});

test('day keys span a leap day', () => {
  const keys = bucketKeys(AT('2028-02-27T00:00:00Z'), AT('2028-03-01T00:00:00Z'), 'day');
  assert.deepEqual(keys, ['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01']);
});

test('month keys roll over the year', () => {
  const keys = bucketKeys(AT('2025-11-01T00:00:00Z'), AT('2026-02-15T00:00:00Z'), 'month');
  assert.deepEqual(keys, ['2025-11', '2025-12', '2026-01', '2026-02']);
});

test('a single-bucket window yields exactly one key', () => {
  assert.deepEqual(bucketKeys(AT('2026-07-29T01:00:00Z'), AT('2026-07-29T23:00:00Z'), 'day'), [
    '2026-07-29',
  ]);
});

test('rangeSpec windows produce exactly `points` keys', () => {
  for (const range of RANGES) {
    const spec = rangeSpec(range, AT('2026-07-29T12:00:00Z'));
    const keys = bucketKeys(spec.from, spec.to, spec.bucket, spec.tz);
    assert.equal(keys.length, spec.points, `${range} produced ${keys.length} keys`);
  }
});

// ---------- zipSeries ----------

test('sparse rows are zero-filled into a dense series', () => {
  const keys = ['2026-07-27', '2026-07-28', '2026-07-29'];
  const rows = [
    { _id: '2026-07-27', revenue: 100, orders: 2 },
    { _id: '2026-07-29', revenue: 50, orders: 1 },
  ];
  assert.deepEqual(zipSeries(rows, keys, ['revenue', 'orders']), [
    { key: '2026-07-27', revenue: 100, orders: 2 },
    { key: '2026-07-28', revenue: 0, orders: 0 },
    { key: '2026-07-29', revenue: 50, orders: 1 },
  ]);
});

test('rows outside the key list are dropped, not appended', () => {
  const series = zipSeries(
    [{ _id: '2020-01-01', revenue: 999 }],
    ['2026-07-29'],
    ['revenue']
  );
  assert.deepEqual(series, [{ key: '2026-07-29', revenue: 0 }]);
});

test('missing, null and non-numeric fields become 0', () => {
  const series = zipSeries(
    [{ _id: 'k', revenue: null, orders: 'nope' }],
    ['k'],
    ['revenue', 'orders', 'absent']
  );
  assert.deepEqual(series, [{ key: 'k', revenue: 0, orders: 0, absent: 0 }]);
});

test('an empty store yields a full-length all-zero series', () => {
  const keys = ['a', 'b', 'c'];
  const series = zipSeries([], keys, ['revenue']);
  assert.equal(series.length, 3);
  assert.ok(series.every((p) => p.revenue === 0));
});

test('zipSeries tolerates junk input instead of throwing', () => {
  assert.deepEqual(zipSeries(null, ['a'], ['x']), [{ key: 'a', x: 0 }]);
  assert.deepEqual(zipSeries([null, undefined, {}], ['a'], ['x']), [{ key: 'a', x: 0 }]);
  assert.deepEqual(zipSeries([{ _id: 'a', x: 1 }], [], ['x']), []);
});

// ---------- deltaPct ----------

test('deltaPct returns null when there is no baseline — never Infinity', () => {
  assert.equal(deltaPct(100, 0), null);
  assert.equal(deltaPct(0, 0), null);
  assert.equal(deltaPct(100, null), null);
  assert.equal(deltaPct(100, undefined), null);
  assert.equal(deltaPct(NaN, 10), null);
});

test('deltaPct computes signed percentage change', () => {
  assert.equal(deltaPct(110, 100), 10);
  assert.equal(deltaPct(90, 100), -10);
  assert.equal(deltaPct(100, 100), 0);
  assert.equal(deltaPct(0, 50), -100);
  assert.equal(deltaPct(150, 50), 200);
});

// ---------- totals + derived rates ----------

test('totalsFrom flattens a single-document $group result', () => {
  assert.deepEqual(totalsFrom([{ _id: null, net: 500, count: 4 }], ['net', 'count']), {
    net: 500,
    count: 4,
  });
});

test('totalsFrom returns zeros for an empty aggregate', () => {
  assert.deepEqual(totalsFrom([], ['net', 'count']), { net: 0, count: 0 });
  assert.deepEqual(totalsFrom(undefined, ['net']), { net: 0 });
});

test('averageOrderValue guards against division by zero', () => {
  assert.equal(averageOrderValue(300, 3), 100);
  assert.equal(averageOrderValue(300, 0), 0);
  assert.equal(averageOrderValue(0, 0), 0);
  assert.equal(averageOrderValue(300, -1), 0);
});

test('conversionRate guards against division by zero', () => {
  assert.equal(conversionRate(5, 20), 25);
  assert.equal(conversionRate(0, 0), 0);
  assert.equal(conversionRate(3, 3), 100);
});
