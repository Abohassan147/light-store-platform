import { CloseIcon } from '../icons';

/* Active filters, shown as removable chips.

   Without this, a filtered list looks identical to an empty one — the classic
   "where did my products go?" moment after a filter was left set in a
   <select> further up the toolbar. */

export default function FilterChips({ chips = [], onClearAll }) {
  if (chips.length === 0) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <span className="text-xs text-neutral-500">الفلاتر النشطة:</span>

      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          onClick={chip.onClear}
          className="inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-gold/5 px-3 py-1 text-xs font-bold text-gold-light transition hover:border-gold/50"
        >
          {chip.label}
          <CloseIcon className="h-3 w-3" />
          <span className="sr-only">إزالة الفلتر</span>
        </button>
      ))}

      {chips.length > 1 && onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="text-xs font-bold text-neutral-500 underline-offset-2 transition hover:text-white hover:underline"
        >
          مسح الكل
        </button>
      )}
    </div>
  );
}
