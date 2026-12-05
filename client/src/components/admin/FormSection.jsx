import { useId, useState } from 'react';
import { ChevronDownIcon } from '../icons';

/* Lifted verbatim from ServicesManage.jsx, plus `collapsible`.

   Collapsing matters for the product drawer: a service has ~30 fields, and
   the ones an admin touches weekly (title, price, availability) were buried
   below SEO overrides and Discord role ids they set once and never revisit.
   Advanced groups now start closed and stay out of the way. */

export default function FormSection({
  title,
  hint = '',
  collapsible = false,
  defaultOpen = true,
  children,
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const expanded = collapsible ? open : true;

  return (
    <section className="mb-6 rounded-xl border border-white/10 bg-coal/60 p-4">
      {collapsible ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={expanded}
          aria-controls={bodyId}
          className="flex w-full items-center justify-between gap-2 text-start"
        >
          <span className="text-sm font-extrabold text-white">{title}</span>
          <ChevronDownIcon
            className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : (
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-white">{title}</h3>
      )}

      {hint && <p className="field-hint">{hint}</p>}

      {/* Unmounted rather than hidden when closed: a hidden required input
          blocks form submission with a validation message nobody can see. */}
      {expanded && (
        <div id={bodyId} className="mt-4">
          {children}
        </div>
      )}
    </section>
  );
}
