import { useId, useMemo, useState } from 'react';
import { linearScale, niceTicks, bandPositions, linePath, areaPath, nearestIndex } from '../../../lib/chart';

/* Revenue-over-time line with an optional dashed previous-period series.

   The component is deliberately dumb: every coordinate comes from lib/chart.js
   (which is unit-tested), and nothing here does arithmetic beyond reading the
   values back out. The SVG is direction-neutral — a viewBox has no RTL — so
   the RTL page needs no special casing, only the axis labels are placed with
   logical CSS.

   A visually-hidden <table> mirrors the data: an SVG path is unreadable to a
   screen reader, and this is a numbers page. */

const PAD = { top: 12, right: 8, bottom: 22, left: 44 };

export default function LineChart({
  series = [],
  previousSeries = [],
  height = 220,
  width = 640,
  formatValue = (v) => String(v),
  formatKey = (k) => k,
  valueKey = 'revenue',
  label = 'الإيرادات',
  previousLabel = 'الفترة السابقة',
}) {
  const titleId = useId();
  const [hover, setHover] = useState(-1);

  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const plotHeight = Math.max(1, height - PAD.top - PAD.bottom);

  const geometry = useMemo(() => {
    const current = series.map((p) => Number(p?.[valueKey]) || 0);
    const previous = previousSeries.map((p) => Number(p?.[valueKey]) || 0);
    const max = Math.max(0, ...current, ...previous);

    const ticks = niceTicks(0, max, 4);
    const axisTop = ticks[ticks.length - 1];
    const y = linearScale([0, axisTop], [plotHeight, 0]);
    const xs = bandPositions(current.length, plotWidth);

    const toPoints = (values) =>
      values.slice(0, xs.length).map((value, i) => ({ x: xs[i], y: y(value) }));

    return {
      xs,
      ticks,
      y,
      currentPoints: toPoints(current),
      // Index-aligned with the current window, so both windows overlay even
      // though their dates differ (Feb has fewer days than Jan)
      previousPoints: toPoints(previous),
      hasPrevious: previous.some((v) => v > 0),
    };
  }, [series, previousSeries, valueKey, plotWidth, plotHeight]);

  const onMove = (e) => {
    // Through the SVG's own screen matrix, NOT rect proportions: the svg is
    // w-full with a fixed height, so preserveAspectRatio letterboxes the
    // drawing into the centre — a proportional mapping is exact at the middle
    // and drifts toward the edges. The CTM accounts for scale + centring.
    const ctm = e.currentTarget.getScreenCTM();
    if (!ctm) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    setHover(nearestIndex(geometry.xs, point.x - PAD.left));
  };

  if (series.length === 0) {
    return (
      <p className="flex h-40 items-center justify-center text-sm text-neutral-600">
        لا توجد بيانات في هذه الفترة
      </p>
    );
  }

  const active = hover >= 0 && hover < series.length ? series[hover] : null;

  return (
    <figure className="m-0">
      <div className="mb-2 flex flex-wrap items-center gap-4 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-neutral-400">
          <span className="h-0.5 w-4 rounded bg-gold" aria-hidden="true" />
          {label}
        </span>
        {geometry.hasPrevious && (
          <span className="inline-flex items-center gap-1.5 text-neutral-500">
            <span
              className="h-0.5 w-4 rounded"
              style={{ backgroundImage: 'repeating-linear-gradient(90deg,#737373 0 3px,transparent 3px 6px)' }}
              aria-hidden="true"
            />
            {previousLabel}
          </span>
        )}
        {active && (
          <span className="ms-auto font-bold text-white">
            {formatKey(active.key)} · <span dir="ltr">{formatValue(active[valueKey])}</span>
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        role="img"
        aria-labelledby={titleId}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(-1)}
      >
        <title id={titleId}>{label}</title>

        <g transform={`translate(${PAD.left} ${PAD.top})`}>
          {geometry.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={0}
                x2={plotWidth}
                y1={geometry.y(tick)}
                y2={geometry.y(tick)}
                stroke="currentColor"
                className="text-white/[0.06]"
              />
              <text
                x={-8}
                y={geometry.y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-neutral-600 text-[10px]"
                direction="ltr"
              >
                {formatValue(tick)}
              </text>
            </g>
          ))}

          {geometry.hasPrevious && (
            <path
              d={linePath(geometry.previousPoints)}
              fill="none"
              stroke="#737373"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
          )}

          <path d={areaPath(geometry.currentPoints, plotHeight)} fill="url(#lineFill)" />
          <path
            d={linePath(geometry.currentPoints)}
            fill="none"
            stroke="#d4af37"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {active && geometry.currentPoints[hover] && (
            <g>
              <line
                x1={geometry.xs[hover]}
                x2={geometry.xs[hover]}
                y1={0}
                y2={plotHeight}
                stroke="#d4af37"
                strokeOpacity="0.35"
              />
              <circle
                cx={geometry.xs[hover]}
                cy={geometry.currentPoints[hover].y}
                r="4"
                fill="#d4af37"
                stroke="#0a0a0a"
                strokeWidth="2"
              />
            </g>
          )}
        </g>

        {/* First and last labels only — 30 dates would overlap into a smear */}
        <text x={PAD.left} y={height - 6} className="fill-neutral-600 text-[10px]" direction="ltr">
          {formatKey(series[0].key)}
        </text>
        <text
          x={width - PAD.right}
          y={height - 6}
          textAnchor="end"
          className="fill-neutral-600 text-[10px]"
          direction="ltr"
        >
          {formatKey(series[series.length - 1].key)}
        </text>

        <defs>
          <linearGradient id="lineFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d4af37" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#d4af37" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>

      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">التاريخ</th>
            <th scope="col">{label}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((point) => (
            <tr key={point.key}>
              <th scope="row">{formatKey(point.key)}</th>
              <td>{formatValue(point[valueKey])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
