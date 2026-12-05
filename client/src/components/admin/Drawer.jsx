import { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CloseIcon } from '../icons';
import { useConfirm } from './ConfirmDialog';

/* Side panel for create/edit forms.

   It replaces the inline panels the admin pages used, where opening a form
   pushed the list down the page and needed a `window.scrollTo` to bring the
   fields into view. The list now stays put and visible behind the panel.

   RTL note: `end-0` (in .drawer-panel) resolves to the LEFT edge, deliberately
   away from the right-hand sidebar. The slide is animated with an explicit
   framer-motion `x` because Tailwind's translate utilities are NOT
   direction-aware in v3 — the same reason tailwind.config.js hardcodes a
   positive marquee translate. This app has no LTR mode, so the value below is
   hardcoded for RTL rather than made bidirectional. */

const SIZES = {
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
};

export default function Drawer({
  open,
  onClose,
  title,
  subtitle = '',
  size = '2xl',
  footer = null,
  isDirty = false,
  children,
}) {
  const confirm = useConfirm();
  const panel = useRef(null);
  const previouslyFocused = useRef(null);

  /* Closing with unsaved edits asks first. The old inline forms discarded
     silently on "✕ إغلاق", which lost a half-filled 30-field product form. */
  const requestClose = useCallback(async () => {
    if (isDirty) {
      const ok = await confirm({
        title: 'إغلاق دون حفظ؟',
        body: 'لديك تعديلات غير محفوظة — ستفقدها إذا أغلقت الآن.',
        confirmLabel: 'إغلاق وتجاهل',
        tone: 'danger',
      });
      if (!ok) return;
    }
    onClose?.();
  }, [confirm, isDirty, onClose]);

  // Lock body scroll so the list behind does not scroll under the panel
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Restore focus to the trigger when the drawer closes
  useEffect(() => {
    if (open) {
      previouslyFocused.current = document.activeElement;
      // Focus the panel itself, not the first field: auto-focusing an input
      // scrolls long forms and pops the keyboard on tablets
      const timer = setTimeout(() => panel.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
    previouslyFocused.current?.focus?.();
    previouslyFocused.current = null;
    return undefined;
  }, [open]);

  /* Esc closes, Tab is trapped inside the panel. Without the trap, tabbing
     walks into the list behind and the admin edits a form they cannot see. */
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const focusable = panel.current.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, requestClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={requestClose}
          />
          <motion.div
            ref={panel}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`drawer-panel ${SIZES[size] || SIZES['2xl']} outline-none`}
            // RTL: the panel rests against the left edge, so it enters from
            // the left — a negative x. Hardcoded, see the header comment.
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'tween', duration: 0.22, ease: 'easeOut' }}
          >
            <header className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-extrabold text-white">{title}</h2>
                {subtitle && <p className="mt-0.5 truncate text-xs text-neutral-500">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={requestClose}
                aria-label="إغلاق"
                className="shrink-0 rounded-lg p-1.5 text-neutral-400 transition hover:bg-white/5 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

            {footer && (
              <footer className="flex items-center justify-end gap-2 border-t border-white/10 bg-coal px-5 py-3.5">
                {footer}
              </footer>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
