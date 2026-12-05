/* The visible price label, composed CLIENT-side from the server's structured
   pricing fields — never from the Arabic `displayPrice` string when the
   structured data is present, so the English storefront stays English.

   Server shape (buildPublicPricing, server/lib/pricing.js):
     displayPriceKind : 'fixed' | 'starts_from' | 'quote' | 'custom_text'
     displayFinalPrice: Number in the PRESENTMENT currency (null for quote/
                        custom_text)
     currency         : the presentment currency of those numbers
     displayPrice     : legacy pre-rendered Arabic string — kept ONLY as the
                        fallback for old/cached responses and unknown kinds.

   Each label is a single translated template ('price.startsFrom' carries the
   {{amount}} placeholder), so word order is owned by the catalog — no manual
   concatenation to break under RTL/LTR.

   Pure (t injected) for the same reason serviceForm.js exists: no React test
   runner, so anything worth testing lives in a plain module. */

import { formatMoney } from '../utils/money.js';

export function priceTagLabel(service, t) {
  const currency = service?.currency || 'usd';
  const amount = service?.displayFinalPrice;
  const hasAmount = amount != null && Number.isFinite(Number(amount));

  switch (service?.displayPriceKind) {
    case 'fixed':
      if (hasAmount) return formatMoney(amount, currency);
      break;
    case 'starts_from':
      if (hasAmount) return t('price.startsFrom', { amount: formatMoney(amount, currency) });
      break;
    case 'quote':
      return t('price.onRequest');
    case 'custom_text':
      // Admin free-text price — `price` arrives already localized by the
      // server overlay (Service.en.price), so it is the right thing to show.
      return service?.price || service?.displayPrice || t('price.onRequest');
    default:
      break;
  }

  // Old responses without displayPriceKind, unknown future kinds, or a
  // structured kind missing its amount — degrade to what always worked.
  return service?.displayPrice || service?.price || t('price.onRequest');
}
