/* Cart-preview text resolution: blockers[], removed[].reason and per-line
   item issues all resolve the same way —
     known code → the errors-catalog template in the ACTIVE language
     unknown code → the server's Arabic message (old caches keep working)
     nothing at all → a localized generic cart error.

   The known-code list is finite and mirrors exactly what the preview can
   emit today (routes/cart.js + the libs behind it) — enumerated here instead
   of probing i18n.exists so this module stays import-clean for node:test.

   Params are sanitized (primitives → strings, everything else '') and every
   template variable gets a default, so no {{placeholder}}, undefined, null
   or [object Object] can ever reach the customer. Output is a plain string
   rendered as a React text node — params can never inject HTML. */

const KNOWN_CODES = new Set([
  // normalizeCartLines (invalid_cart blockers)
  'cart_empty', 'cart_too_many_lines', 'invalid_service_id',
  'cart_duplicate_service', 'quantity_invalid', 'cart_total_units_exceeded',
  // per-line quantity/stock issues
  'quantity_not_allowed', 'quantity_out_of_range', 'out_of_stock', 'insufficient_stock',
  // pricing ceiling
  'cart_total_too_high',
  // removed lines + their summary blocker
  'cart_items_removed', 'cart_service_gone', 'cart_removed_unavailable', 'cart_removed_not_payable',
  // abuse gates (advisory blockers)
  'pending_orders', 'open_quotes', 'open_tickets', 'daily_orders',
  // coupon preview verdicts (couponInfo.errorCode)
  'coupon_invalid', 'coupon_inactive', 'coupon_not_started', 'coupon_expired',
  'coupon_exhausted', 'coupon_user_limit', 'coupon_not_for_service',
  'coupon_not_for_cart', 'coupon_min_order', 'coupon_service_discount_better',
]);

const PARAM_DEFAULTS = { title: '', min: '', max: '', remaining: '', count: '', limit: '' };

function sanitizeParams(params) {
  const safe = {};
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    for (const [key, value] of Object.entries(params)) {
      safe[key] =
        typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    }
  }
  return safe;
}

// Core resolver — works for any { code, params, message } trio.
export function cartBlockerText(blocker, t) {
  const code = blocker?.code;
  if (code && KNOWN_CODES.has(code)) {
    return t(`errors:${code}`, { ...PARAM_DEFAULTS, ...sanitizeParams(blocker?.params) });
  }
  return blocker?.message || t('errors:cart_blocked');
}

// removed[] entries carry their text as `reason` instead of `message`.
export function removedReasonText(entry, t) {
  return cartBlockerText(
    { code: entry?.code, params: entry?.params, message: entry?.reason },
    t
  );
}

// Per-line issue on a priced item ('' = clean line, render nothing).
export function cartLineIssueText(item, t) {
  if (!item?.issueCode && !item?.issue) return '';
  return cartBlockerText(
    { code: item?.issueCode, params: item?.issueParams, message: item?.issue },
    t
  );
}

// couponInfo from the preview: `code` is the COUPON code the customer typed —
// the translation code rides as errorCode/errorParams. A valid coupon with
// no note renders nothing; an invalid one with neither code nor message (old
// caches at their emptiest) gets the generic coupon error.
export function couponMessageText(info, t) {
  if (!info) return '';
  const code = info.errorCode;
  if (code && KNOWN_CODES.has(code)) {
    return t(`errors:${code}`, { ...PARAM_DEFAULTS, ...sanitizeParams(info.errorParams) });
  }
  if (info.message) return info.message;
  return info.valid === false ? t('errors:coupon_error') : '';
}
