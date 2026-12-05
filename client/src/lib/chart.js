/* Pure geometry for the admin dashboard's hand-rolled SVG charts.

   Why no chart library: the client ships four runtime dependencies total, and
   Recharts/Chart.js would add ~60–90 kB gzipped to the storefront bundle for
   three charts on an admin-only route behind a login. Their RTL support also
   needs overrides at every axis and tooltip, while an SVG viewBox is
   direction-neutral by construction — the tick order is simply whatever this
   module emits. And with no React test runner in the project, a library's
   output would be untestable here, whereas everything below runs under
   `node --test` today. Same pattern as carouselMath.js.

   All functions are pure: no React, no DOM, no mutation of inputs, and the
   same arguments always produce the same string (Strict Mode double-renders
   draw identical paths).

   Coordinate space: SVG user units with y growing DOWNWARD, so a larger value
   yields a SMALLER y. Callers pass a viewBox-sized {width, height} and get
   back numbers already in that space — the components never do arithmetic. */

/* Rounds to 2dp and strips the trailing zeros, so path strings stay short and
   byte-identical across renders (12.10 and 12.1 must not alternate). */
function n(value) {
  const rounded = Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

const finite = (value, fallback = 0) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

/* Maps a value from `domain` to `range`. A zero-width domain (every value
   identical — a flat week, or an all-zero empty store) would divide by zero,
   so it collapses to the range's midpoint: a flat line through the middle
   rather than NaN or a line pinned to an edge. */
export function linearScale([d0, d1], [r0, r1]) {
  const from = finite(d0);
  const to = finite(d1);
  const span = to - from;
  if (span === 0) {
    const mid = (finite(r0) + finite(r1)) / 2;
    return () => mid;
  }
  return (value) => finite(r0) + ((finite(value) - from) / span) * (finite(r1) - finite(r0));
}

/* Human-friendly axis ticks covering [min, max] — steps of 1/2/5×10ⁿ only, so
   labels read 0, 50, 100 rather than 0, 43.7, 87.4. Always returns at least
   two ticks; an all-zero series yields [0, 1] so the axis still has a scale. */
export function niceTicks(min, max, count = 4) {
  const lo = finite(min);
  const hi = finite(max);
  if (hi <= lo) return [lo, lo + 1];

  const target = Math.max(2, Math.floor(count));
  const rawStep = (hi - lo) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;

  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks = [];
  // Half-step of slack absorbs float drift so the top tick is never dropped
  for (let t = start; t <= end + step / 2; t += step) ticks.push(n(t));
  return ticks;
}

/* Evenly spaced x positions for `count` points across [0, width].

   A single point is centred rather than pinned to x=0, where it would render
   as an invisible half-mark against the axis. */
export function bandPositions(count, width) {
  const total = Math.max(0, Math.floor(finite(count)));
  const w = finite(width);
  if (total === 0) return [];
  if (total === 1) return [n(w / 2)];
  return Array.from({ length: total }, (_, i) => n((i / (total - 1)) * w));
}

/* `d` for a polyline through [{x, y}]. Empty input yields '' — an empty `d`
   renders nothing, while a malformed one makes the browser log a parse error
   on every frame. */
export function linePath(points) {
  const list = Array.isArray(points) ? points.filter((p) => p && Number.isFinite(Number(p.y))) : [];
  if (list.length === 0) return '';
  return list.map((p, i) => `${i === 0 ? 'M' : 'L'}${n(p.x)} ${n(p.y)}`).join(' ');
}

/* `d` for the filled band under a line, closed along `baselineY`. */
export function areaPath(points, baselineY) {
  const list = Array.isArray(points) ? points.filter((p) => p && Number.isFinite(Number(p.y))) : [];
  if (list.length === 0) return '';
  const base = n(baselineY);
  const first = list[0];
  const last = list[list.length - 1];
  return `${linePath(list)} L${n(last.x)} ${base} L${n(first.x)} ${base} Z`;
}

/* Rectangles for a vertical bar chart.

   Bars are centred on their band so they line up with the line chart's points
   at the same index — the dashboard overlays a shared hover cursor across
   both, and an off-by-half-a-band would make the cursor point at the wrong
   bar. Zero and negative values produce a zero-height rect (kept in the array
   so indexes stay aligned with the series). */
export function barRects(values, { width, height, max, gap = 0.3 } = {}) {
  const list = Array.isArray(values) ? values : [];
  if (list.length === 0) return [];
  const w = finite(width);
  const h = finite(height);
  const top = finite(max) > 0 ? finite(max) : 1;
  const band = w / list.length;
  const barWidth = Math.max(1, band * (1 - Math.min(0.9, Math.max(0, finite(gap, 0.3)))));

  return list.map((value, i) => {
    const v = Math.max(0, finite(value));
    const barHeight = Math.min(h, (v / top) * h);
    return {
      x: n(i * band + (band - barWidth) / 2),
      y: n(h - barHeight),
      width: n(barWidth),
      height: n(barHeight),
      value: v,
    };
  });
}

/* Stacked bars: `series` is an array of equal-length value arrays, drawn
   bottom-up in order. Returns one rect array per series, all index-aligned. */
export function stackBars(series, { width, height, max, gap = 0.3 } = {}) {
  const stacks = Array.isArray(series) ? series.filter(Array.isArray) : [];
  if (stacks.length === 0) return [];
  const length = Math.max(...stacks.map((s) => s.length));
  const h = finite(height);

  // Auto-scale to the tallest total when no explicit max is given
  const totals = Array.from({ length }, (_, i) =>
    stacks.reduce((sum, s) => sum + Math.max(0, finite(s[i])), 0)
  );
  const top = finite(max) > 0 ? finite(max) : Math.max(1, ...totals);

  const offsets = new Array(length).fill(0);
  return stacks.map((values) => {
    const padded = Array.from({ length }, (_, i) => Math.max(0, finite(values[i])));
    const rects = barRects(padded, { width, height, max: top, gap });
    return rects.map((rect, i) => {
      const lifted = { ...rect, y: n(rect.y - offsets[i]) };
      offsets[i] += rect.height;
      return lifted;
    });
  });
}

/* Donut segments as SVG arc paths, drawn clockwise from 12 o'clock.

   Returns [] for an all-zero total (nothing to slice); the component renders
   an empty-state ring instead. A single non-zero value would need a 360° arc,
   which SVG cannot express in one command (start and end points coincide), so
   it is capped just under a full turn — visually complete, geometrically valid. */
export function donutArcs(values, { radius = 50, thickness = 16, cx = 0, cy = 0 } = {}) {
  const list = (Array.isArray(values) ? values : []).map((v) => Math.max(0, finite(v)));
  const total = list.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return [];

  const rOuter = finite(radius, 50);
  const rInner = Math.max(0, rOuter - finite(thickness, 16));
  const FULL = Math.PI * 2;
  const MAX_ANGLE = FULL - 0.0001;

  const point = (r, angle) => ({
    x: n(finite(cx) + r * Math.sin(angle)),
    y: n(finite(cy) - r * Math.cos(angle)),
  });

  let start = 0;
  return list.map((value) => {
    const share = value / total;
    const sweep = Math.min(share * FULL, MAX_ANGLE);
    const end = start + sweep;
    const large = sweep > Math.PI ? 1 : 0;

    const o1 = point(rOuter, start);
    const o2 = point(rOuter, end);
    const i2 = point(rInner, end);
    const i1 = point(rInner, start);

    const d =
      `M${o1.x} ${o1.y} ` +
      `A${n(rOuter)} ${n(rOuter)} 0 ${large} 1 ${o2.x} ${o2.y} ` +
      `L${i2.x} ${i2.y} ` +
      `A${n(rInner)} ${n(rInner)} 0 ${large} 0 ${i1.x} ${i1.y} Z`;

    start = end;
    return { d, value, pct: n(share * 100) };
  });
}

/* Compact `d` for an inline sparkline scaled to its own extent. */
export function sparkPath(values, { width = 80, height = 24, padding = 1 } = {}) {
  const list = (Array.isArray(values) ? values : []).map((v) => finite(v));
  if (list.length === 0) return '';
  const pad = finite(padding, 1);
  const x = linearScale([0, Math.max(1, list.length - 1)], [pad, finite(width, 80) - pad]);
  const y = linearScale([Math.min(...list), Math.max(...list)], [finite(height, 24) - pad, pad]);
  return linePath(list.map((value, i) => ({ x: x(i), y: y(value) })));
}

/* Index of the series point nearest a pointer x — the hover lookup shared by
   every chart. Returns -1 for an empty series so callers can skip the tooltip
   without a separate length check. */
export function nearestIndex(positions, x) {
  const list = Array.isArray(positions) ? positions : [];
  if (list.length === 0) return -1;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < list.length; i += 1) {
    const distance = Math.abs(finite(list[i]) - finite(x));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}
