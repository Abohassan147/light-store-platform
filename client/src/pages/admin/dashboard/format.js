/* Shared formatters for the dashboard.

   Kept out of the components so the currency symbol and date style are
   defined once — the old dashboard hardcoded a trailing "$" at three separate
   call sites, which would have quietly lied on a store configured in another
   currency. */

// Money/symbol formatting lives in utils/money.js with the storefront
// formatter so the symbol table is defined exactly once.
import { currencySymbol, formatMoneyCompact } from '../../../utils/money';

export { currencySymbol };
export const money = formatMoneyCompact;

export function count(value) {
  return (Number(value) || 0).toLocaleString('en-US');
}

export function percent(value) {
  return `${(Number(value) || 0).toFixed(1)}%`;
}

/* Bucket key ('2026-07-29' or '2026-07') → a short axis label.

   Parsed as plain strings rather than through `new Date()`: the key is
   already in the ANALYTICS_TZ civil calendar, and re-parsing it as UTC then
   formatting it in the browser's zone would shift every label by a day for
   anyone west of Greenwich. */
const MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export function bucketLabel(key) {
  const parts = String(key || '').split('-');
  if (parts.length === 3) return `${Number(parts[2])}/${Number(parts[1])}`;
  if (parts.length === 2) return `${MONTHS[Number(parts[1]) - 1] || parts[1]} ${parts[0]}`;
  return String(key || '');
}
