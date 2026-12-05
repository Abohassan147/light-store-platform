import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';

/* Promise-based confirmation, replacing `window.confirm` across the panel.

   Native confirm() cannot be styled, cannot show the entity name in context,
   cannot require a typed confirmation, and on some browsers is suppressed
   entirely after repeated use — which would silently turn "delete?" into
   "deleted". This renders a real dialog and resolves a promise:

     if (await confirm({ title: '…', tone: 'danger' })) { … }

   `requireText` gates irreversible actions behind typing the exact name, the
   standard guard against a mis-aimed click on the wrong row. */

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const [typed, setTyped] = useState('');
  const resolver = useRef(null);
  const confirmButton = useRef(null);
  const previouslyFocused = useRef(null);

  const settle = useCallback((result) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    setTyped('');
    // Return focus to whatever opened the dialog
    previouslyFocused.current?.focus?.();
    previouslyFocused.current = null;
    resolve?.(result);
  }, []);

  const confirm = useCallback((options = {}) => {
    previouslyFocused.current = document.activeElement;
    setTyped('');
    setRequest({
      title: options.title || 'تأكيد الإجراء',
      body: options.body || '',
      confirmLabel: options.confirmLabel || 'تأكيد',
      cancelLabel: options.cancelLabel || 'إلغاء',
      tone: options.tone === 'danger' ? 'danger' : 'default',
      requireText: options.requireText || '',
    });
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  // Esc always cancels; the dialog is modal so nothing behind it should react
  useEffect(() => {
    if (!request) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        settle(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [request, settle]);

  useEffect(() => {
    if (request && !request.requireText) confirmButton.current?.focus();
  }, [request]);

  const ready = !request?.requireText || typed.trim() === request.requireText.trim();

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {request && (
              <motion.div
                className="fixed inset-0 z-[80] flex items-center justify-center bg-night/80 p-4 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onMouseDown={(e) => {
                  // Backdrop click cancels — but only when the press STARTED
                  // on the backdrop, so a drag out of the dialog never closes it
                  if (e.target === e.currentTarget) settle(false);
                }}
              >
                <motion.div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="confirm-title"
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={{ duration: 0.15 }}
                  className="w-full max-w-md rounded-2xl border border-white/10 bg-card p-6 shadow-2xl"
                >
                  <h2 id="confirm-title" className="mb-2 text-lg font-extrabold text-white">
                    {request.title}
                  </h2>
                  {request.body && (
                    <p className="mb-4 text-sm leading-relaxed text-neutral-400">{request.body}</p>
                  )}

                  {request.requireText && (
                    <label className="mb-5 block">
                      <span className="label">
                        للتأكيد، اكتب: <b className="text-neutral-200">{request.requireText}</b>
                      </span>
                      <input
                        autoFocus
                        className="input-sm"
                        value={typed}
                        onChange={(e) => setTyped(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && ready) settle(true);
                        }}
                      />
                    </label>
                  )}

                  <div className="flex justify-end gap-2">
                    <button type="button" className="btn-quiet" onClick={() => settle(false)}>
                      {request.cancelLabel}
                    </button>
                    <button
                      type="button"
                      ref={confirmButton}
                      disabled={!ready}
                      onClick={() => settle(true)}
                      className={
                        request.tone === 'danger'
                          ? 'inline-flex items-center justify-center rounded-xl bg-red-500/90 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40'
                          : 'btn-primary'
                      }
                    >
                      {request.confirmLabel}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </ConfirmContext.Provider>
  );
}

/* Falls back to window.confirm when no provider is mounted, so a component
   used outside AdminLayout still asks the question instead of silently
   proceeding with a destructive action. */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return (
    ctx ||
    (async (options = {}) =>
      window.confirm([options.title, options.body].filter(Boolean).join('\n\n')))
  );
}
