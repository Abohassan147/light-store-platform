/* Server-side pagination controls — the السابق/التالي idiom lifted verbatim
   from ReviewsManage.jsx (previously the only paginated page) so the
   Monitoring Center's five paginated lists don't hand-roll five copies. */

export default function Pagination({ page = 1, pages = 1, total = null, onPage }) {
  if (!pages || pages <= 1) return null;

  return (
    <div className="mt-5 flex items-center justify-center gap-3 text-sm">
      <button
        type="button"
        className="btn-ghost"
        disabled={page <= 1}
        onClick={() => onPage?.(Math.max(1, page - 1))}
      >
        السابق
      </button>
      <span className="text-neutral-500" dir="ltr">
        {page} / {pages}
      </span>
      <button
        type="button"
        className="btn-ghost"
        disabled={page >= pages}
        onClick={() => onPage?.(page + 1)}
      >
        التالي
      </button>
      {total != null && (
        <span className="text-xs text-neutral-600">
          (<span dir="ltr">{Number(total).toLocaleString('en-US')}</span> سجل)
        </span>
      )}
    </div>
  );
}
