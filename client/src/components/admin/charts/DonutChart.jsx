import { useId } from 'react';
import { donutArcs } from '../../../lib/chart';

/* Revenue share by category.

   The palette is fixed and ordered: slices are sorted by value on the server,
   so the top category is always the brightest gold and the tail fades to
   neutral — the ranking is readable without matching colours to a legend.
   Every slice is also labelled with its own percentage, because colour alone
   is not an accessible encoding. */

const PALETTE = ['#d4af37', '#e8c96a', '#a8862a', '#8a7a4a', '#6b6355', '#4d4a45', '#3a3835', '#2b2a28'];

export default function DonutChart({ items = [], formatValue = (v) => String(v), size = 180 }) {
  const titleId = useId();
  const arcs = donutArcs(
    items.map((item) => item.value),
    { radius: size / 2 - 4, thickness: size / 5, cx: 0, cy: 0 }
  );

  if (arcs.length === 0) {
    return (
      <p className="flex h-40 items-center justify-center text-sm text-neutral-600">
        لا توجد مبيعات في هذه الفترة
      </p>
    );
  }

  const total = items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);

  return (
    <figure className="m-0 flex flex-wrap items-center gap-5">
      <svg
        viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
        width={size}
        height={size}
        className="shrink-0"
        role="img"
        aria-labelledby={titleId}
      >
        <title id={titleId}>توزيع الإيرادات على التصنيفات</title>
        {arcs.map((arc, i) => (
          <path key={items[i]?.label ?? i} d={arc.d} fill={PALETTE[i % PALETTE.length]} />
        ))}
        <text
          x="0"
          y="-2"
          textAnchor="middle"
          className="fill-white text-[13px] font-bold"
          direction="ltr"
        >
          {formatValue(total)}
        </text>
        <text x="0" y="13" textAnchor="middle" className="fill-neutral-500 text-[9px]">
          الإجمالي
        </text>
      </svg>

      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
        {items.map((item, i) => (
          <li key={item.label} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: PALETTE[i % PALETTE.length] }}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate text-neutral-300">{item.label}</span>
            <span className="shrink-0 text-xs text-neutral-500" dir="ltr">
              {arcs[i]?.pct ?? 0}%
            </span>
            <span className="shrink-0 font-bold text-neutral-200" dir="ltr">
              {formatValue(item.value)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
