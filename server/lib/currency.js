import { stripeCurrency } from './stripe.js';
import { availableCurrencies } from './fx.js';

// Presentment-currency resolution — the single seam through which every
// customer-facing price decides its currency. Order of precedence: explicit
// query param → X-Currency header (the SPA's api client) → ls_currency
// cookie → the signed-in user's saved preference → the store base. Anything
// not currently servable (disabled, or no usable FX rate) is ignored.
export function resolveCurrency(req) {
  const supported = availableCurrencies();
  const pick = (value) => {
    const c = String(value || '').trim().toLowerCase();
    return c && supported.includes(c) ? c : null;
  };
  if (req) {
    return (
      pick(req.query?.currency) ||
      pick(typeof req.get === 'function' ? req.get('x-currency') : null) ||
      pick(req.cookies?.ls_currency) ||
      pick(req.user?.preferredCurrency) ||
      stripeCurrency
    );
  }
  return stripeCurrency;
}

export { availableCurrencies };
