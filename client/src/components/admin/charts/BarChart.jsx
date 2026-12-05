import { useId, useMemo, useState } from 'react';
import { stackBars, niceTicks, linearScale, nearestIndex } from '../../../lib/chart';

/* Stacked bars — orders created, with the paid subset filled in.

   Stacked rather than side-by-side because paid orders are a SUBSET of created
   ones: two adjacent bars would invite reading them as separate populations
   and double-counting the total. */

const PAD = { top: 12, right: 8, bottom: 22, left: 40 };

export default function BarChart({
  series = [],
  height = 220,
  width = 640,
  formatKey = (k) => k,
  totalKey = 'orders',
  partKey = 'paidOrders',
  totalLabel = 'طلبات',
  partLabel = 'مدفوعة',
}) {
  const titleId = useId();
  const [hover, setHover] = useState(-1);

  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const plotHeight = Math.max(1, height - PAD.top - PAD.bottom);

  const geometry = useMemo(() => {
    const paid = series.map((p) => Math.max(0, Number(p?.[partKey]) || 0));
    // The remainder, so the stack's total equals `orders` rather than
    // orders + paid (which would double-count every paid order)
    const rest = series.map((p, i) => Math.max(0, (Number(p?.[totalKey]) || 0) - paid[i]));

    const totals = series.map((p) => Math.max(0, Number(p?.[totalKey]) || 0));
    const ticks = niceTicks(0, Math.max(0, ...totals), 4);
    const axisTop = ticks[ticks.length - 1];

    const [paidRects, restRects] = stackBars([paid, rest], {
      width: plotWidth,
      height: plotHeight,
      max: axisTop,
    });

    return {
      paidRects: paidRects || [],
      restRects: restRects || [],
      ticks,
      y: linearScale([0, axisTop], [plotHeight, 0]),
      // Bar centres, for the hover lookup
      centres: (paidRects || []).map((r) => r.x + r.width / 2),
    };
  }, [series, totalKey, partKey, plotWidth, plotHeight]);

  const onMove = (e) => {
    // Through the SVG's own screen matrix — see LineChart.onMove: the svg is
    // letterboxed by preserveAspectRatio, so rect proportions drift off-centre.
    const ctm = e.currentTarget.getScreenCTM();
    if (!ctm) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    setHover(nearestIndex(geometry.centres, point.x - PAD.left));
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
          <span className="h-2.5 w-2.5 rounded-sm bg-gold" aria-hidden="true" />
          {partLabel}
        </span>
        <span className="inline-flex items-center gap-1.5 text-neutral-500">
          <span className="h-2.5 w-2.5 rounded-sm bg-white/15" aria-hidden="true" />
          غير مدفوعة
        </span>
        {active && (
          <span className="ms-auto font-bold text-white">
            {formatKey(active.key)} ·{' '}
            <span dir="ltr">
              {active[partKey]}/{active[totalKey]}
            </span>{' '}
            {totalLabel}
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
        <title id={titleId}>{totalLabel}</title>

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
                {tick}
              </text>
            </g>
          ))}

          {geometry.restRects.map((rect, i) => (
            <rect
              key={`rest-${series[i]?.key ?? i}`}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx="2"
              className={hover === i ? 'fill-white/25' : 'fill-white/10'}
            />
          ))}
          {geometry.paidRects.map((rect, i) => (
            <rect
              key={`paid-${series[i]?.key ?? i}`}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx="2"
              fill="#d4af37"
              fillOpacity={hover === i || hover === -1 ? 1 : 0.55}
            />
          ))}
        </g>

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
      </svg>

      <table className="sr-only">
        <caption>{totalLabel}</caption>
        <thead>
          <tr>
            <th scope="col">التاريخ</th>
            <th scope="col">{totalLabel}</th>
            <th scope="col">{partLabel}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((point) => (
            <tr key={point.key}>
              <th scope="row">{formatKey(point.key)}</th>
              <td>{point[totalKey]}</td>
              <td>{point[partKey]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
