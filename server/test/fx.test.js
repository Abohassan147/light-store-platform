// FX engine + presentment conversion. Pure-state tests: the in-memory fx
// snapshot is injected via __setFxStateForTests — no DB, no network.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getRate,
  convertFromUsd,
  availableCurrencies,
  fxIsFresh,
  FX_STALE_MS,
  __setFxStateForTests,
} from '../lib/fx.js';
import { minPayable, convertPricingResult, computeCartPricing, round2 } from '../lib/pricing.js';

const FRESH = new Date();
const STALE = new Date(Date.now() - FX_STALE_MS - 60_000);

function seed({ fetchedAt = FRESH, config = {} } = {}) {
  __setFxStateForTests({
    rates: { EUR: 0.9, ILS: 3.7, AED: 3.6725, SAR: 3.75 },
    fetchedAt,
    config: {
      enabledCurrencies: ['usd', 'eur', 'ils', 'aed', 'sar'],
      markupPercent: {},
      manualRates: {},
      ...config,
    },
  });
}

test('usd rate is always exactly 1, fresh or stale', () => {
  seed({ fetchedAt: STALE });
  assert.equal(getRate('usd'), 1);
  assert.equal(convertFromUsd(25, 'usd'), 25);
});

test('a fresh feed rate converts and rounds to 2 decimals', () => {
  seed();
  assert.equal(getRate('eur'), 0.9);
  assert.equal(convertFromUsd(19.99, 'eur'), round2(19.99 * 0.9));
  assert.equal(convertFromUsd(10, 'ils'), 37);
});

test('markup shapes the effective rate', () => {
  seed({ config: { markupPercent: { eur: 10 } } });
  assert.equal(getRate('eur'), 0.9 * 1.1);
  assert.equal(convertFromUsd(100, 'eur'), round2(100 * 0.9 * 1.1));
});

test('manual override wins over the feed and survives staleness', () => {
  seed({ fetchedAt: STALE, config: { manualRates: { ils: 3.5 } } });
  assert.equal(getRate('ils'), 3.5);
  // the other currencies have only the stale feed → unusable
  assert.equal(getRate('eur'), null);
  assert.equal(convertFromUsd(10, 'eur'), null);
});

test('stale rates disable every feed-based currency', () => {
  seed({ fetchedAt: STALE });
  assert.equal(fxIsFresh(), false);
  assert.deepEqual(availableCurrencies(), ['usd']);
});

test('availableCurrencies = enabled ∩ has-a-usable-rate, usd first', () => {
  seed({ config: { enabledCurrencies: ['usd', 'eur', 'ils'] } });
  assert.deepEqual(availableCurrencies(), ['usd', 'eur', 'ils']);
  seed({ config: { enabledCurrencies: ['usd', 'xxx'] } });
  assert.deepEqual(availableCurrencies(), ['usd']);
});

test('minPayable knows the per-currency Stripe floors and is conservative for unknowns', () => {
  assert.equal(minPayable('usd'), 0.5);
  assert.equal(minPayable('eur'), 0.5);
  assert.equal(minPayable('ils'), 2);
  assert.equal(minPayable('aed'), 2);
  assert.equal(minPayable('sar'), 2);
  assert.equal(minPayable('xyz'), 2);
});

// ---------- convertPricingResult ----------

const service = (priceAmount) => ({
  priceType: 'fixed',
  priceAmount,
  allowOnlinePayment: true,
  discount: { enabled: false },
});

test('rate 1 returns the pricing result untouched (same reference)', () => {
  const cart = computeCartPricing({ items: [{ service: service(25), quantity: 2 }] });
  assert.equal(convertPricingResult(cart, 1), cart);
});

test('conversion scales every money field and keeps flags/quantities', () => {
  const cart = computeCartPricing({ items: [{ service: service(25), quantity: 2 }] });
  const out = convertPricingResult(cart, 3.7);
  assert.equal(out.finalPrice, round2(cart.finalPrice * 3.7));
  assert.equal(out.basePrice, round2(cart.basePrice * 3.7));
  assert.equal(out.items[0].lineTotal, round2(cart.items[0].lineTotal * 3.7));
  assert.equal(out.items[0].unitPrice, round2(cart.items[0].unitPrice * 3.7));
  assert.equal(out.items[0].quantity, cart.items[0].quantity);
  assert.equal(out.ok, true);
  // the original result is not mutated
  assert.equal(cart.finalPrice, 50);
});

test('a failed pricing result passes through conversion untouched', () => {
  const failed = { ok: false, message: 'x' };
  assert.equal(convertPricingResult(failed, 3.7), failed);
});
