// FX engine — fetches USD-based exchange rates on a schedule, keeps an
// in-memory snapshot for the hot request paths (currency resolution and
// price conversion are synchronous), and persists rates so a restart keeps
// serving converted prices.
//
// The store's pricing math runs entirely in USD (see lib/pricing.js);
// conversion happens ONCE at the presentation/charge boundary via
// convertFromUsd. Multi-currency presentment therefore requires the base
// STRIPE_CURRENCY to be usd — on any other base the store stays
// single-currency and every helper here degrades to that.

import FxRates from '../models/FxRates.js';
import SiteSettings from '../models/SiteSettings.js';
import { round2 } from './pricing.js';
import { stripeCurrency } from './stripe.js';
import { logError } from './discordLog.js';

const FX_API_URL = process.env.FX_API_URL || 'https://open.er-api.com/v6/latest/USD';

const parsedRefresh = Number(process.env.FX_REFRESH_MS);
export const FX_REFRESH_MS =
  Number.isFinite(parsedRefresh) && parsedRefresh >= 60_000 ? parsedRefresh : 12 * 60 * 60 * 1000;

// Older than this and fetched rates are no longer trusted: the storefront
// silently degrades to USD-only until a fetch succeeds (manual admin
// overrides keep working — they don't depend on the feed).
export const FX_STALE_MS = 72 * 60 * 60 * 1000;

const FIRST_FETCH_DELAY_MS = 30 * 1000;

// In-memory snapshot, refreshed by initFx/the sweeper/admin saves.
const state = {
  rates: {}, // UPPERCASE ISO → units per 1 USD
  fetchedAt: null,
  config: { enabledCurrencies: ['usd'], markupPercent: {}, manualRates: {} },
};

const mapToPlain = (m) => {
  if (!m) return {};
  if (m instanceof Map) return Object.fromEntries(m);
  return { ...m };
};

const lower = (c) => String(c || '').trim().toLowerCase();

export function fxIsFresh(now = Date.now()) {
  return !!state.fetchedAt && now - new Date(state.fetchedAt).getTime() < FX_STALE_MS;
}

// Effective rate for 1 USD → currency, or null when the currency can't be
// served right now. Manual admin override wins over the feed; the per-currency
// markup (to absorb Stripe's settlement FX fee) applies to both.
export function getRate(currency) {
  const c = lower(currency);
  if (!c || c === 'usd') return 1;
  const manual = Number(state.config.manualRates[c]);
  const fetched = Number(state.rates[c.toUpperCase()]);
  const base = manual > 0 ? manual : fxIsFresh() && fetched > 0 ? fetched : null;
  if (base == null) return null;
  const markup = Number(state.config.markupPercent[c]) || 0;
  return base * (1 + markup / 100);
}

// USD amount → presentment currency, rounded to 2 decimals; null when the
// currency has no usable rate.
export function convertFromUsd(amountUsd, currency) {
  const rate = getRate(currency);
  if (rate == null) return null;
  return round2(Number(amountUsd) * rate);
}

// Currencies the storefront may offer right now: the base always, plus every
// admin-enabled currency that actually has a usable rate. On a non-USD base
// the store is single-currency by design (see module comment).
export function availableCurrencies() {
  if (stripeCurrency !== 'usd') return [stripeCurrency];
  const enabled = state.config.enabledCurrencies || [];
  const extras = enabled.filter((c) => c !== 'usd' && getRate(c) != null);
  return ['usd', ...extras];
}

// Reload the admin currency configuration into memory. Called at boot, by
// the sweeper, and by the admin settings route right after a save so toggles
// take effect immediately.
export async function refreshFxConfig() {
  const settings = await SiteSettings.getSingleton();
  const cfg = settings.currencyConfig || {};
  const enabled = (Array.isArray(cfg.enabledCurrencies) ? cfg.enabledCurrencies : [])
    .map(lower)
    .filter((c) => /^[a-z]{3}$/.test(c));
  state.config = {
    enabledCurrencies: enabled.length ? enabled : ['usd'],
    markupPercent: mapToPlain(cfg.markupPercent),
    manualRates: mapToPlain(cfg.manualRates),
  };
}

export async function fetchFxRates() {
  const res = await fetch(FX_API_URL, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`FX API responded ${res.status}`);
  const data = await res.json();
  const rates = data?.rates;
  if (data?.result !== 'success' || !rates || typeof rates !== 'object') {
    throw new Error('FX API returned no usable rates');
  }
  const clean = {};
  for (const [code, value] of Object.entries(rates)) {
    const n = Number(value);
    if (/^[A-Za-z]{3}$/.test(code) && Number.isFinite(n) && n > 0) clean[code.toUpperCase()] = n;
  }
  if (!Object.keys(clean).length) throw new Error('FX API rates were all invalid');

  const doc = await FxRates.getSingleton();
  doc.base = 'USD';
  doc.rates = clean;
  doc.fetchedAt = new Date();
  doc.source = FX_API_URL;
  await doc.save();

  state.rates = clean;
  state.fetchedAt = doc.fetchedAt;
  return { count: Object.keys(clean).length, fetchedAt: doc.fetchedAt };
}

// Boot-time load: stored rates + config so the very first requests already
// convert. Never throws — a store with no rates simply serves USD only.
export async function initFx() {
  try {
    const doc = await FxRates.getSingleton();
    state.rates = mapToPlain(doc.rates);
    state.fetchedAt = doc.fetchedAt;
  } catch (err) {
    console.warn('[fx] could not load stored rates:', err.message);
  }
  try {
    await refreshFxConfig();
  } catch (err) {
    console.warn('[fx] could not load currency config:', err.message);
  }
}

export function startFxSweeper() {
  const sweep = () => {
    refreshFxConfig().catch((err) => console.warn('[fx] config refresh failed:', err.message));
    fetchFxRates()
      .then(({ count }) => console.log(`[fx] refreshed ${count} rates`))
      .catch((err) => {
        console.warn('[fx] rate fetch failed:', err.message);
        logError({ module: 'lib/fx.js', operation: 'fetch FX rates', err }).catch(() => {});
      });
  };
  setTimeout(sweep, FIRST_FETCH_DELAY_MS).unref?.();
  const timer = setInterval(sweep, FX_REFRESH_MS);
  timer.unref?.();
  return timer;
}

// Test hook — inject a deterministic snapshot without touching the DB.
export function __setFxStateForTests({ rates, fetchedAt, config } = {}) {
  if (rates) state.rates = rates;
  if (fetchedAt !== undefined) state.fetchedAt = fetchedAt;
  if (config) state.config = { ...state.config, ...config };
}
