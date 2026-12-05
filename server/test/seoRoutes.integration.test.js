// resolveSeo reads SiteSettings, so this needs a database — hence its own file
// and its own throwaway DB (parallel test files must never race).
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { resolveSeo } from '../lib/seoRender.js';

let connected = false;
try {
  await mongoose.connect(
    process.env.TEST_MONGO_URI_SEO || 'mongodb://127.0.0.1:27017/lightstore_test_seo',
    { serverSelectionTimeoutMS: 2000 }
  );
  connected = true;
} catch {
  // MongoDB unavailable — self-skips
}
const skip = !connected && 'MongoDB not reachable — integration tests skipped';

/* Every real page must be resolvable. A path missing from resolveSeo's table
   falls through to a 404, which the Vite dev server hides by serving the SPA
   for every path — so in production the page breaks on a direct visit or a
   refresh while looking fine in development. /cart shipped that way once. */
test('every storefront page resolves — private ones as 200 + noindex', { skip }, async () => {
  for (const p of ['/', '/services', '/categories', '/portfolio', '/contact']) {
    const { status, seo } = await resolveSeo(p);
    assert.equal(status, 200, `${p} must resolve`);
    assert.notEqual(seo.robots, 'noindex, nofollow', `${p} must stay indexable`);
  }

  for (const p of ['/cart', '/cart/checkout', '/account', '/account/orders', '/admin', '/orders/x']) {
    const { status, seo } = await resolveSeo(p);
    assert.equal(status, 200, `${p} must LOAD (a 404 breaks refresh in production)`);
    assert.equal(seo.robots, 'noindex, nofollow', `${p} must never be indexed`);
  }

  // A genuinely unknown path still 404s
  assert.equal((await resolveSeo('/no-such-page')).status, 404);
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});
