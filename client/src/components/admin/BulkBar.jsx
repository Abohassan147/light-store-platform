import { AnimatePresence, motion } from 'framer-motion';
import { useConfirm } from './ConfirmDialog';

/* Sticky action bar for multi-select operations.

   Destructive actions declare `confirm`, and irreversible ones additionally
   pass `requireText` so the admin types the confirmation phrase. There is no
   server-side trash: a bulk delete cannot be undone, so it is never offered a
   "تراجع" toast — only reversible actions (availability, featured) get one. */

export default function BulkBar({ count = 0, onClear, actions = [], busy = false }) {
  const confirm = useConfirm();

  const run = async (action) => {
    if (action.confirm) {
      const ok = await confirm({
        title: action.confirm.title,
        body: action.confirm.body,
        confirmLabel: action.label,
        tone: action.tone === 'danger' ? 'danger' : 'default',
        requireText: action.confirm.requireText || '',
      });
      if (!ok) return;
    }
    action.onClick?.();
  };

  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={{ type: 'tween', duration: 0.2 }}
          className="fixed inset-x-0 bottom-0 z-[60] flex justify-center p-4"
        >
          <div className="flex max-w-full flex-wrap items-center gap-2 rounded-2xl border border-gold/25 bg-card/95 px-4 py-3 shadow-2xl backdrop-blur">
            <span className="text-sm font-bold text-white">
              <span dir="ltr">{count}</span> محدّدة
            </span>

            <span className="mx-1 h-5 w-px bg-white/10" aria-hidden="true" />

            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                disabled={busy || action.disabled}
                onClick={() => run(action)}
                className={action.tone === 'danger' ? 'btn-danger' : 'btn-ghost'}
              >
                {action.label}
              </button>
            ))}

            <button
              type="button"
              onClick={onClear}
              disabled={busy}
              className="ms-1 text-xs font-bold text-neutral-500 transition hover:text-white"
            >
              إلغاء التحديد
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
