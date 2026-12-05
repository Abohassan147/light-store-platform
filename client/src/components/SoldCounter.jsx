import { useTranslation } from 'react-i18next';
import { soldCountText } from '../lib/soldCount';

// "تم البيع 4128 مرة" social proof — renders nothing at zero, so services
// with no sales history (and no admin baseline) look exactly as before.
// Normalization + label live in lib/soldCount.js; number agreement lives in
// the catalog's plural forms (common:sold.count_*).
export default function SoldCounter({ soldTotal, className = '' }) {
  const { t } = useTranslation('common');
  const label = soldCountText(soldTotal, t);
  if (!label) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-xs text-neutral-400 ${className}`}>
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M6 7h12l1.5 13.5H4.5L6 7z" strokeLinejoin="round" />
        <path d="M9 10V6a3 3 0 0 1 6 0v4" strokeLinecap="round" />
      </svg>
      {label}
    </span>
  );
}
