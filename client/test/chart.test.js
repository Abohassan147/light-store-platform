// Pure chart-geometry tests (src/lib/chart.js). No DOM, no React — same shape
// as carouselMath.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linearScale,
  niceTicks,
  bandPositions,
  linePath,
  areaPath,
  barRects,
  stackBars,
  donutArcs,
  sparkPath,
  nearestIndex,
} from '../src/lib/chart.js';

// ---------- linearScale ----------

test('linearScale maps domain onto range, inverted for SVG y', () => {
  const x = linearScale([0, 10], [0, 100]);
  assert.equal(x(0), 0);
  assert.equal(x(5), 50);
  assert.equal(x(10), 100);

  // y grows downward: the largest value maps to the smallest y
  const y = linearScale([0, 100], [200, 0]);
  assert.equal(y(0), 200);
  assert.equal(y(100), 0);
  assert.equal(y(50), 100);
});

test('a flat domain collapses to the range midpoint instead of dividing by zero', () => {
  const y = linearScale([5, 5], [200, 0]);
  assert.equal(y(5), 100);
  assert.equal(y(999), 100);
  assert.ok(Number.isFinite(y(0)));
});

test('an all-zero store produces a finite scale, never NaN', () => {
  const y = linearScale([0, 0], [100, 0]);
  assert.ok(Number.isFinite(y(0)));
});

test('linearScale coerces junk to 0 rather than emitting NaN', () => {
  const y = linearScale([0, 10], [0, 100]);
  assert.equal(y(undefined), 0);
  assert.equal(y(null), 0);
  assert.equal(y('nope'), 0);
});

// ---------- niceTicks ----------

test('ticks use 1/2/5 steps and span the data', () => {
  const ticks = niceTicks(0, 100, 4);
  assert.equal(ticks[0], 0);
  assert.ok(ticks[ticks.length - 1] >= 100);
  const step = ticks[1] - ticks[0];
  const mantissa = step / 10 ** Math.floor(Math.log10(step));
  assert.ok([1, 2, 5, 10].includes(Math.round(mantissa * 100) / 100), `step ${step}`);
});

test('ticks are ascending, unique and include the maximum', () => {
  for (const [lo, hi] of [
    [0, 7],
    [0, 1],
    [0, 12345],
    [0, 0.5],
    [3, 97],
  ]) {
    const ticks = niceTicks(lo, hi, 4);
    assert.ok(ticks.length >= 2, `${lo}..${hi}`);
    assert.deepEqual([...ticks].sort((a, b) => a - b), ticks, `${lo}..${hi} not ascending`);
    assert.equal(new Set(ticks).size, ticks.length, `${lo}..${hi} has duplicates`);
    assert.ok(ticks[ticks.length - 1] >= hi, `${lo}..${hi} top tick below max`);
    assert.ok(ticks[0] <= lo, `${lo}..${hi} first tick above min`);
  }
});

test('a degenerate range still yields a usable two-tick axis', () => {
  assert.deepEqual(niceTicks(0, 0), [0, 1]);
  assert.deepEqual(niceTicks(5, 5), [5, 6]);
  assert.deepEqual(niceTicks(10, 2), [10, 11]); // reversed input
});

// ---------- bandPositions ----------

test('band positions spread points evenly across the width', () => {
  assert.deepEqual(bandPositions(5, 100), [0, 25, 50, 75, 100]);
  assert.deepEqual(bandPositions(2, 10), [0, 10]);
});

test('a single point is centred, not pinned to the axis', () => {
  assert.deepEqual(bandPositions(1, 100), [50]);
});

test('zero points yields an empty array', () => {
  assert.deepEqual(bandPositions(0, 100), []);
});

// ---------- linePath / areaPath ----------

test('linePath emits one M followed by L commands', () => {
  const d = linePath([
    { x: 0, y: 10 },
    { x: 5, y: 20 },
    { x: 10, y: 0 },
  ]);
  assert.equal(d, 'M0 10 L5 20 L10 0');
});

test('empty or all-invalid input yields an empty d, never a malformed one', () => {
  assert.equal(linePath([]), '');
  assert.equal(linePath(null), '');
  assert.equal(linePath([{ x: 1, y: NaN }]), '');
  assert.equal(areaPath([], 100), '');
});

test('linePath skips points with a non-finite y but keeps the rest', () => {
  const d = linePath([
    { x: 0, y: 5 },
    { x: 5, y: NaN },
    { x: 10, y: 15 },
  ]);
  assert.equal(d, 'M0 5 L10 15');
});

test('areaPath closes the band down to the baseline', () => {
  const d = areaPath(
    [
      { x: 0, y: 10 },
      { x: 10, y: 20 },
    ],
    100
  );
  assert.equal(d, 'M0 10 L10 20 L10 100 L0 100 Z');
});

test('path output is stable across identical calls (Strict Mode re-render)', () => {
  const points = [
    { x: 0, y: 1 / 3 },
    { x: 1, y: 2 / 3 },
  ];
  assert.equal(linePath(points), linePath(points));
  assert.equal(sparkPath([1, 2, 3]), sparkPath([1, 2, 3]));
});

// ---------- barRects ----------

test('bars are centred in their band and share the same width', () => {
  const rects = barRects([1, 2, 3], { width: 300, height: 100, max: 3 });
  assert.equal(rects.length, 3);
  const widths = new Set(rects.map((r) => r.width));
  assert.equal(widths.size, 1);
  // Band 0 spans 0..100, so a centred bar's midpoint is 50
  assert.equal(rects[0].x + rects[0].width / 2, 50);
  assert.equal(rects[1].x + rects[1].width / 2, 150);
});

test('bar heights are proportional and bottom-aligned', () => {
  const rects = barRects([0, 50, 100], { width: 300, height: 200, max: 100 });
  assert.equal(rects[0].height, 0);
  assert.equal(rects[1].height, 100);
  assert.equal(rects[2].height, 200);
  for (const r of rects) assert.equal(r.y + r.height, 200);
});

test('negative and junk values render as zero-height bars, keeping indexes aligned', () => {
  const rects = barRects([-5, null, 10], { width: 300, height: 100, max: 10 });
  assert.equal(rects.length, 3);
  assert.equal(rects[0].height, 0);
  assert.equal(rects[1].height, 0);
  assert.equal(rects[2].height, 100);
});

test('an all-zero series does not divide by zero', () => {
  const rects = barRects([0, 0, 0], { width: 300, height: 100, max: 0 });
  assert.ok(rects.every((r) => r.height === 0 && Number.isFinite(r.y)));
});

test('bars never overflow the plot height', () => {
  const rects = barRects([500], { width: 100, height: 100, max: 100 });
  assert.equal(rects[0].height, 100);
  assert.ok(rects[0].y >= 0);
});

// ---------- stackBars ----------

test('stacked segments sit on top of each other without gaps', () => {
  const [bottom, topLayer] = stackBars(
    [
      [10, 0],
      [10, 5],
    ],
    { width: 200, height: 100, max: 20 }
  );
  // Bottom layer is anchored to the axis
  assert.equal(bottom[0].y + bottom[0].height, 100);
  // Top layer rests exactly on the bottom one
  assert.equal(topLayer[0].y + topLayer[0].height, bottom[0].y);
});

test('stacked bars auto-scale to the tallest total when no max is given', () => {
  const [a, b] = stackBars(
    [
      [5, 1],
      [5, 1],
    ],
    { width: 200, height: 100 }
  );
  // Column 0 totals 10 = the max, so it fills the full height
  assert.equal(a[0].height + b[0].height, 100);
});

test('stacked series of unequal length stay index-aligned', () => {
  const [a, b] = stackBars([[1, 2, 3], [1]], { width: 300, height: 100 });
  assert.equal(a.length, 3);
  assert.equal(b.length, 3);
  assert.equal(b[1].height, 0);
});

test('stackBars tolerates empty and junk input', () => {
  assert.deepEqual(stackBars([], { width: 100, height: 100 }), []);
  assert.deepEqual(stackBars(null, { width: 100, height: 100 }), []);
});

// ---------- donutArcs ----------

test('donut shares sum to 100% and each arc is a closed path', () => {
  const arcs = donutArcs([25, 25, 50], { radius: 50, thickness: 16 });
  assert.equal(arcs.length, 3);
  assert.equal(
    arcs.reduce((sum, a) => sum + a.pct, 0),
    100
  );
  for (const a of arcs) {
    assert.ok(a.d.startsWith('M'), a.d);
    assert.ok(a.d.endsWith('Z'), a.d);
    assert.ok(!a.d.includes('NaN'), a.d);
  }
});

test('a single 100% slice does not degenerate into an invisible full circle', () => {
  const [arc] = donutArcs([10]);
  assert.equal(arc.pct, 100);
  assert.ok(!arc.d.includes('NaN'));
  // A true 360° arc would have identical start and end points and vanish
  const coords = arc.d.match(/-?\d+(\.\d+)?/g).map(Number);
  assert.ok(coords.some((v) => Number.isFinite(v)));
});

test('an all-zero or empty donut yields no arcs', () => {
  assert.deepEqual(donutArcs([]), []);
  assert.deepEqual(donutArcs([0, 0]), []);
  assert.deepEqual(donutArcs(null), []);
});

test('negative slices are clamped to zero rather than inverting the arc', () => {
  const arcs = donutArcs([-10, 10]);
  assert.equal(arcs[0].pct, 0);
  assert.equal(arcs[1].pct, 100);
});

// ---------- sparkPath ----------

test('sparkline fits inside its box', () => {
  const d = sparkPath([1, 5, 3, 9], { width: 80, height: 24, padding: 1 });
  const coords = d.match(/-?\d+(\.\d+)?/g).map(Number);
  const xs = coords.filter((_, i) => i % 2 === 0);
  const ys = coords.filter((_, i) => i % 2 === 1);
  assert.ok(Math.min(...xs) >= 1 && Math.max(...xs) <= 79, d);
  assert.ok(Math.min(...ys) >= 1 && Math.max(...ys) <= 23, d);
});

test('a flat sparkline draws a horizontal line, not NaN', () => {
  const d = sparkPath([4, 4, 4]);
  assert.ok(!d.includes('NaN'), d);
  const ys = d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1);
  assert.equal(new Set(ys).size, 1);
});

test('sparkPath handles empty and single-point input', () => {
  assert.equal(sparkPath([]), '');
  assert.ok(sparkPath([5]).startsWith('M'));
});

// ---------- nearestIndex ----------

test('nearestIndex finds the closest band to the pointer', () => {
  const positions = [0, 50, 100];
  assert.equal(nearestIndex(positions, 0), 0);
  assert.equal(nearestIndex(positions, 49), 1);
  assert.equal(nearestIndex(positions, 90), 2);
  assert.equal(nearestIndex(positions, -20), 0); // clamps to the ends
  assert.equal(nearestIndex(positions, 500), 2);
});

test('nearestIndex returns -1 for an empty series', () => {
  assert.equal(nearestIndex([], 10), -1);
  assert.equal(nearestIndex(null, 10), -1);
});
