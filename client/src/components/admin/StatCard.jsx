import { Link } from 'react-router-dom';
import Ico from './Ico';

/* Dashboard KPI tile with an optional previous-period comparison.

   `delta` is a percentage or null. null renders "—", never "+∞%" or a bogus
   +100%: going from no sales to some sales is not a percentage, and showing
   one invites reading noise as a trend. That is why the server's deltaPct()
   returns null for a zero baseline rather than a number.

   Every figure is dir="ltr" — an unwrapped "1,240$" or "-12%" renders with the
   sign and currency on the wrong side inside an RTL paragraph. */

const TONES = {
  gold: 'text-gold',
  ok: 'text-emerald-400',
  warn: 'text-amber-400',
  danger: 'text-red-400',
  plain: 'text-white',
};

function DeltaBadge({ delta, label }) {
  if (delta === null || delta === undefined || !Number.isFinite(Number(delta))) {
    return (
      <span className="text-[11px] text-neutral-600" title="لا توجد بيانات للفترة السابقة للمقارنة">
        — {label}
      </span>
    );
  }

  const value = Number(delta);
  const flat = Math.abs(value) < 0.05;
  const tone = flat ? 'text-neutral-500' : value > 0 ? 'text-emerald-400' : 'text-red-400';

  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${tone}`}>
      {!flat && <Ico name={value > 0 ? 'up' : 'down'} className="h-3 w-3" />}
      <span dir="ltr">{Math.abs(value).toFixed(1)}%</span>
      <span className="font-normal text-neutral-600">{label}</span>
    </span>
  );
}

export default function StatCard({
  label,
  value,
  delta,
  deltaLabel = 'عن الفترة السابقة',
  tone = 'plain',
  icon = null,
  to = '',
  hint = '',
  loading = false,
}) {
  if (loading) {
    return (
      <div className="stat-tile animate-pulse">
        <div className="mb-3 h-7 w-24 rounded bg-white/5" />
        <div className="h-3 w-32 rounded bg-white/5" />
      </div>
    );
  }

  const body = (
    <>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className={`text-2xl font-black ${TONES[tone] || TONES.plain}`} dir="ltr">
          {value}
        </p>
        {icon && (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/15 bg-gold/5 text-gold">
            {icon}
          </span>
        )}
      </div>
      <p className="text-sm text-neutral-400">{label}</p>
      {delta !== undefined && (
        <div className="mt-2">
          <DeltaBadge delta={delta} label={deltaLabel} />
        </div>
      )}
      {hint && <p className="field-hint">{hint}</p>}
    </>
  );

  if (to) {
    return (
      <Link to={to} className="stat-tile block hover:border-gold/30 hover:shadow-gold">
        {body}
      </Link>
    );
  }
  return <div className="stat-tile">{body}</div>;
}
