import { useTranslation } from 'react-i18next';
import { CART_MAX_QTY_PER_LINE } from '../lib/cartLimits';

/* RTL-safe −/+ stepper clamped to a service's [min, max].

   Uses flex order rather than absolute positioning so it mirrors correctly
   with the document direction, and logical borders so the divider lands on the
   right side in Arabic. The clamp here is convenience only — the server
   re-checks every quantity (lib/cart.js quantityIssue). */
export default function QuantityStepper({
  value,
  onChange,
  min = 1,
  max = CART_MAX_QTY_PER_LINE,
  label,
  size = 'md',
}) {
  const { t } = useTranslation('common');
  const groupLabel = label || t('quantity.label');
  const lo = Math.max(1, Number(min) || 1);
  const hi = Math.min(Math.max(lo, Number(max) || 1), CART_MAX_QTY_PER_LINE);
  const current = Math.min(Math.max(lo, Number(value) || lo), hi);

  const clamp = (n) => onChange(Math.min(Math.max(lo, n), hi));
  const btn =
    'flex items-center justify-center font-black text-neutral-300 transition hover:bg-white/5 hover:text-gold disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-300';
  const dims = size === 'sm' ? 'h-8 w-8 text-sm' : 'h-10 w-10';

  return (
    <div
      className="inline-flex items-stretch overflow-hidden rounded-lg border border-white/10 bg-night"
      role="group"
      aria-label={groupLabel}
    >
      <button
        type="button"
        className={`${btn} ${dims}`}
        onClick={() => clamp(current - 1)}
        disabled={current <= lo}
        aria-label={t('quantity.decrease')}
      >
        −
      </button>
      <input
        type="number"
        className={`w-12 border-x border-white/10 bg-transparent text-center font-bold text-white outline-none focus:bg-white/5 ${
          size === 'sm' ? 'text-sm' : ''
        }`}
        dir="ltr"
        inputMode="numeric"
        min={lo}
        max={hi}
        step="1"
        value={current}
        aria-label={groupLabel}
        onChange={(e) => {
          // Let the field be transiently empty while typing; commit on blur
          const next = Number(e.target.value);
          if (Number.isInteger(next)) clamp(next);
        }}
        onBlur={(e) => clamp(Math.trunc(Number(e.target.value)) || lo)}
      />
      <button
        type="button"
        className={`${btn} ${dims}`}
        onClick={() => clamp(current + 1)}
        disabled={current >= hi}
        aria-label={t('quantity.increase')}
      >
        +
      </button>
    </div>
  );
}
