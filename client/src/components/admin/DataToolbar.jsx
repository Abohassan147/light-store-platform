import { useEffect, useState } from 'react';
import { SearchIcon } from '../icons';

/* Search + filters + view toggle strip.

   The search box is debounced internally (300 ms) and keeps its own draft
   state, so typing stays responsive on lists that re-filter every keystroke
   while the parent only sees settled values. */

function GridGlyph({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function TableGlyph({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M3 15h18M9 9.5V20" strokeLinecap="round" />
    </svg>
  );
}

export default function DataToolbar({
  search = '',
  onSearchChange,
  placeholder = 'بحث…',
  filters = [],
  viewMode = null,
  onViewModeChange,
  right = null,
  sticky = true,
}) {
  const [draft, setDraft] = useState(search);

  // Follow external resets (a "clear all" in FilterChips, or a deep link)
  useEffect(() => setDraft(search), [search]);

  useEffect(() => {
    if (draft === search) return undefined;
    const timer = setTimeout(() => onSearchChange?.(draft), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  return (
    <div className={sticky ? 'admin-toolbar' : 'mb-4 flex flex-wrap items-center gap-2'}>
      {onSearchChange && (
        <div className="relative min-w-[200px] flex-1">
          {/* ps-10 / start-3 keep the icon on the correct side in RTL */}
          <SearchIcon className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
          <input
            type="search"
            className="input-sm ps-9"
            placeholder={placeholder}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </div>
      )}

      {filters.map((filter) => (
        <select
          key={filter.key}
          className="input-sm !w-auto"
          value={filter.value}
          aria-label={filter.label}
          onChange={(e) => filter.onChange?.(e.target.value)}
        >
          {filter.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ))}

      {viewMode && (
        <div className="flex items-center gap-0.5 rounded-lg border border-white/10 p-0.5" role="group" aria-label="طريقة العرض">
          {[
            { key: 'grid', label: 'بطاقات', Glyph: GridGlyph },
            { key: 'table', label: 'جدول', Glyph: TableGlyph },
          ].map(({ key, label, Glyph }) => (
            <button
              key={key}
              type="button"
              onClick={() => onViewModeChange?.(key)}
              aria-pressed={viewMode === key}
              title={label}
              className={`rounded p-1.5 transition ${
                viewMode === key ? 'bg-gold/15 text-gold' : 'text-neutral-500 hover:text-white'
              }`}
            >
              <Glyph />
              <span className="sr-only">{label}</span>
            </button>
          ))}
        </div>
      )}

      {right}
    </div>
  );
}
