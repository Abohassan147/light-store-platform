// Central currency formatter — the only place amounts become display text.
// Currency comes from the API (order.currency / service.currency), never a
// hardcoded "$", so a non-USD Stripe configuration renders correctly.
// The locale controls digit shaping/grouping only; it defaults to 'en-US'
// (Western digits), which is also what the Arabic storefront shows today.
export function formatMoney(amount, currency = 'usd', locale = 'en-US') {
  const n = Number(amount || 0);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: String(currency || 'usd').toUpperCase(),
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    // Unknown/invalid currency code — degrade to "25 XYZ" rather than crash
    return `${n} ${String(currency || '').toUpperCase()}`.trim();
  }
}

const CURRENCY_SYMBOLS = { usd: '$', eur: '€', gbp: '£', sar: 'ر.س', aed: 'د.إ', ils: '₪' };

export function currencySymbol(code) {
  return CURRENCY_SYMBOLS[String(code || '').toLowerCase()] || String(code || '').toUpperCase();
}

/* KPI-tile money style (admin dashboard), always rendered inside dir="ltr"
   by the caller. Whole amounts drop the decimals — "1,240$" reads better
   than "1,240.00$" in a tile — but fractional ones keep both places so 19.9
   never displays as 19.9 vs 19.90 inconsistently across rows. */
export function formatMoneyCompact(value, code = 'usd') {
  const num = Number(value) || 0;
  const symbol = currencySymbol(code);
  const hasFraction = Math.abs(num % 1) > 0.004;
  return `${num.toLocaleString('en-US', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })}${symbol}`;
}
