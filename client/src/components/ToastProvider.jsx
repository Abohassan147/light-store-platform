import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { CloseIcon } from './icons';
import Ico from './admin/Ico';

/* Panel-wide toasts.

   Mounted ONCE in AdminLayout so no page wires up a notice element of its own.
   Before this, every admin page carried its own `notice`/`error`/`msg` state
   and rendered a <p> somewhere near the top — except CategoriesManage, which
   had no success feedback at all: saving a category just closed the form and
   left the admin guessing.

   `undo` is offered only for reversible mutations. Deletes never get one —
   there is no server-side trash, so an undo button there would be a lie. */

const ToastContext = createContext(null);

const TONES = {
  success: { cls: 'alert-ok', icon: 'success' },
  error: { cls: 'alert-error', icon: 'error' },
  info: { cls: 'alert-info', icon: 'info' },
};

const DEFAULT_MS = 4000;

export function ToastProvider({ children }) {
  // tr, not t — the toast map below already uses `t` for each toast object
  const { t: tr } = useTranslation('common');
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const nextId = useRef(0);

  const dismiss = useCallback((id) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (tone, message, { undo, duration = DEFAULT_MS } = {}) => {
      if (!message) return null;
      const id = (nextId.current += 1);
      setToasts((list) => [...list, { id, tone, message: String(message), undo }]);
      // 0 / Infinity keeps a toast until it is dismissed by hand
      if (Number.isFinite(duration) && duration > 0) {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration)
        );
      }
      return id;
    },
    [dismiss]
  );

  const toast = useMemo(
    () => ({
      success: (message, options) => push('success', message, options),
      error: (message, options) => push('error', message, { duration: 6000, ...options }),
      info: (message, options) => push('info', message, options),
      dismiss,
    }),
    [push, dismiss]
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-start gap-2 p-4 sm:max-w-md"
            role="status"
            aria-live="polite"
          >
            <AnimatePresence initial={false}>
              {toasts.map((t) => {
                const tone = TONES[t.tone] || TONES.info;
                return (
                  <motion.div
                    key={t.id}
                    layout
                    initial={{ opacity: 0, y: 16, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.97 }}
                    transition={{ duration: 0.18 }}
                    className={`${tone.cls} pointer-events-auto flex w-full items-start gap-3 shadow-lg`}
                  >
                    <Ico name={tone.icon} className="mt-0.5 h-4 w-4 shrink-0" />
                    <p className="min-w-0 flex-1 leading-relaxed">{t.message}</p>
                    {t.undo && (
                      <button
                        type="button"
                        onClick={() => {
                          dismiss(t.id);
                          t.undo();
                        }}
                        className="shrink-0 rounded-lg border border-current/30 px-2.5 py-1 text-xs font-bold hover:bg-white/10"
                      >
                        {tr('actions.undo')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => dismiss(t.id)}
                      aria-label={tr('actions.closeNotification')}
                      className="shrink-0 opacity-60 transition hover:opacity-100"
                    >
                      <CloseIcon className="h-4 w-4" />
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>,
          document.body
        )}
    </ToastContext.Provider>
  );
}

/* Never throws when the provider is missing: a page rendered outside
   AdminLayout (or in a future test harness) degrades to silent no-ops rather
   than crashing the whole panel over a notification. */
const NOOP_TOAST = {
  success: () => null,
  error: () => null,
  info: () => null,
  dismiss: () => {},
};

export function useToast() {
  return useContext(ToastContext) || NOOP_TOAST;
}
