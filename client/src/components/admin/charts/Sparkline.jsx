import { sparkPath } from '../../../lib/chart';

/* Inline trend line for stat tiles. Decorative by design: the number beside it
   carries the meaning, so it is aria-hidden rather than duplicating the value
   into the accessibility tree. */

export default function Sparkline({ values = [], width = 80, height = 24, className = '' }) {
  const d = sparkPath(values, { width, height });
  if (!d) return null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
