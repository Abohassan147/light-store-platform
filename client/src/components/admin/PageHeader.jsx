import { Link } from 'react-router-dom';
import { ArrowLeftIcon } from '../icons';

/* The title block every admin page hand-rolled slightly differently.

   `stats` renders inline counters next to the title ("12 خدمة · 3 مخفية") so a
   page states its own scale without spending a whole card row on it.
   Numbers are wrapped in dir="ltr": the page is RTL, and an unwrapped
   "12 / 3" renders in the wrong order next to Arabic text. */

export default function PageHeader({ title, subtitle, stats = [], actions = null, backTo = '' }) {
  return (
    <header className="mb-6">
      {backTo && (
        <Link
          to={backTo}
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-bold text-neutral-500 transition hover:text-gold"
        >
          {/* The arrow points at the inline-start edge; in RTL that is the right */}
          <ArrowLeftIcon className="h-4 w-4 rotate-180" />
          رجوع
        </Link>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-black text-white">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-neutral-500">{subtitle}</p>}

          {stats.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
              {stats.map((stat) => (
                <span key={stat.label} className="inline-flex items-center gap-1.5">
                  <b className={stat.tone === 'warn' ? 'text-amber-400' : 'text-neutral-300'} dir="ltr">
                    {stat.value}
                  </b>
                  {stat.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
