const RANGES = [
  { key: '7d', label: '7 أيام' },
  { key: '30d', label: '30 يوم' },
  { key: '12m', label: '12 شهر' },
];

/* Range selector.

   The timezone is displayed, not hidden: buckets are cut in ANALYTICS_TZ
   (UTC unless the server sets it), and there is no site-wide timezone
   setting. An admin in the Gulf reading a "daily" figure that actually ends
   at 3am local time would file it as wrong data — showing the zone turns a
   confusing number into an explainable one. */

export default function RangePicker({ value, onChange, timezone = '', disabled = false }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className="flex items-center gap-0.5 rounded-xl border border-white/10 p-0.5"
        role="group"
        aria-label="الفترة الزمنية"
      >
        {RANGES.map((range) => (
          <button
            key={range.key}
            type="button"
            disabled={disabled}
            onClick={() => onChange?.(range.key)}
            aria-pressed={value === range.key}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-40 ${
              value === range.key
                ? 'bg-gold/15 text-gold'
                : 'text-neutral-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            {range.label}
          </button>
        ))}
      </div>

      {timezone && (
        <span
          className="text-[11px] text-neutral-600"
          title="الأيام والشهور تُحتسب حسب هذه المنطقة الزمنية"
        >
          التوقيت: <span dir="ltr">{timezone}</span>
        </span>
      )}
    </div>
  );
}
