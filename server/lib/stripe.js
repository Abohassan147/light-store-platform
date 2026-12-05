import Stripe from 'stripe';

// Stripe is optional: the whole app works with STRIPE_ENABLED=false —
// fixed-price services then fall back to the quote/Discord-ticket flow.
export const stripeEnabled =
  process.env.STRIPE_ENABLED === 'true' && !!process.env.STRIPE_SECRET_KEY;

export const stripe = stripeEnabled ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

// Currency must be a real ISO 4217 code — a typo here would otherwise flow
// into every order snapshot and Stripe session. Falls back loudly to usd.
const rawCurrency = (process.env.STRIPE_CURRENCY || 'usd').trim().toLowerCase();
export const stripeCurrency = /^[a-z]{3}$/.test(rawCurrency) ? rawCurrency : 'usd';
if (stripeCurrency !== rawCurrency) {
  console.warn(`STRIPE_CURRENCY "${rawCurrency}" is not a valid ISO currency code — falling back to "usd"`);
}
