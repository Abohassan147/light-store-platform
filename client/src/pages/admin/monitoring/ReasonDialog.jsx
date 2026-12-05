import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/* Confirmation dialog WITH a mandatory reason field.

   The shared ConfirmDialog covers yes/no (and typed-phrase) confirmation, but
   every sensitive Monitoring action — suspension, blocking, role changes,
   session revocation — must record WHY in the immutable audit log, and the
   server rejects the call without a reason. So the reason is captured in the
   same dialog that confirms the action, not in a second prompt. */

export default function ReasonDialog({
  open,
  title,
  body = '',
  confirmLabel = 'تأكيد',
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose,
}) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const valid = reason.trim().length >= 3;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={() => !busy && onClose?.()} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="card relative w-full max-w-md !p-5"
      >
        <h3 className="mb-1 text-lg font-extrabold text-white">{title}</h3>
        {body && <p className="mb-3 text-sm text-neutral-400">{body}</p>}

        <label className="label" htmlFor="reason-dialog-input">
          السبب (إلزامي — يُسجل في سجل التدقيق)
        </label>
        <textarea
          id="reason-dialog-input"
          className="input min-h-[80px]"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="اكتب سبباً واضحاً لهذا الإجراء…"
          maxLength={500}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
        />

        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="button" className="btn-quiet" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
            disabled={!valid || busy}
            onClick={() => onConfirm?.(reason.trim())}
          >
            {busy ? '…جارٍ التنفيذ' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
