/* Segmented time-range picker shared by the monitoring tabs. Presets write
   ?range=; choosing custom dates writes ?from=&to= and clears the preset —
   the server treats the two shapes the same way (routes/adminMonitoring.js
   resolveRange).

   `defaultRange` MUST match the server-side fallback of the endpoint the tab
   calls: the default preset is written as an EMPTY param (clean URLs), and
   the server then applies its own fallback — if the two disagree, the pressed
   button lies about what the list shows. Requests/overview fall back to 24h,
   security events to 30d. */

export const RANGE_PRESETS = [
  { key: '1h', label: 'آخر ساعة' },
  { key: '24h', label: '24 ساعة' },
  { key: '7d', label: '7 أيام' },
  { key: '30d', label: '30 يوماً' },
];
export const RANGE_LABEL = Object.fromEntries(RANGE_PRESETS.map((p) => [p.key, p.label]));

export default function RangeButtons({ params, setParamsBulk, defaultRange = '24h' }) {
  const range = params.get('range') || (params.get('from') || params.get('to') ? 'custom' : defaultRange);

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 p-0.5" role="group" aria-label="النطاق الزمني">
        {RANGE_PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            aria-pressed={range === preset.key}
            onClick={() => setParamsBulk({ range: preset.key === defaultRange ? '' : preset.key, from: '', to: '' })}
            className={`rounded px-3 py-1.5 text-xs font-bold transition ${
              range === preset.key ? 'bg-gold/15 text-gold' : 'text-neutral-500 hover:text-white'
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <label className="flex items-center gap-1.5 text-xs text-neutral-500">
        من
        <input
          type="date"
          className="input-sm !w-auto"
          dir="ltr"
          value={params.get('from') || ''}
          onChange={(e) => setParamsBulk({ from: e.target.value, range: '' })}
        />
      </label>
      <label className="flex items-center gap-1.5 text-xs text-neutral-500">
        إلى
        <input
          type="date"
          className="input-sm !w-auto"
          dir="ltr"
          value={params.get('to') || ''}
          onChange={(e) => setParamsBulk({ to: e.target.value, range: '' })}
        />
      </label>
    </div>
  );
}
