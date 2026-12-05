/* Pure cart logic: parse, validate, merge, clamp.

   Kept out of CartContext for the same reason serviceForm.js and
   serviceFilters.js exist — the project has no React test runner, so anything
   worth testing has to live in a plain module.

   IMPORTANT: the display fields stored per line (title, image, priceAmount)
   are a CACHE so the cart renders instantly on load. They are never the source
   of any money shown at checkout — that always comes from /api/cart/preview.

   No React, no mutation of inputs. */

import { CART_MAX_LINES, CART_MAX_QTY_PER_LINE, CART_MAX_TOTAL_UNITS } from './cartLimits.js';

export const CART_STORAGE_KEY = 'ls_cart';

// Bumped if the stored shape ever changes; anything else is discarded rather
// than migrated — a cart is cheap to rebuild and impossible to guess wrong.
export const CART_VERSION = 1;

const isObjectId = (value) => /^[a-f\d]{24}$/i.test(String(value || ''));

// Type-checked before coercion: Number(true) is 1 and Number([]) is 0, so
// coercing first would quietly turn junk in a hand-edited ls_cart into a valid
// quantity. Mirrors normalizeCartLines in server/lib/cart.js.
const cleanQuantity = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return Math.min(n, CART_MAX_QTY_PER_LINE);
};

// One stored line, or null when it is unusable
function sanitizeItem(raw) {
  if (!raw || !isObjectId(raw.serviceId)) return null;
  const quantity = cleanQuantity(raw.quantity);
  if (quantity === null) return null;
  return {
    serviceId: String(raw.serviceId),
    slug: String(raw.slug || ''),
    title: String(raw.title || ''),
    image: String(raw.image || ''),
    quantity,
    priceAmount: Number(raw.priceAmount) || 0,
    currency: String(raw.currency || 'usd'),
  };
}

/* Enforces every cart-shape rule at once: valid lines only, no duplicates,
   within the line ceiling, and within the total-units ceiling (trimming the
   last lines rather than failing, so a corrupt cart degrades instead of
   blocking the customer). Always returns a NEW array. */
export function sanitizeItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const items = [];
  const seen = new Set();
  let units = 0;

  for (const raw of rawItems) {
    if (items.length >= CART_MAX_LINES) break;
    const item = sanitizeItem(raw);
    if (!item || seen.has(item.serviceId)) continue;

    if (units + item.quantity > CART_MAX_TOTAL_UNITS) {
      const room = CART_MAX_TOTAL_UNITS - units;
      if (room < 1) break;
      item.quantity = room;
    }
    seen.add(item.serviceId);
    units += item.quantity;
    items.push(item);
  }
  return items;
}

/* Reads the cart out of storage. Corrupt JSON, a wrong version, junk
   quantities or a hand-edited localStorage all yield an empty/pruned cart —
   never a throw. */
export function readCart(storage) {
  try {
    const raw = storage?.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== CART_VERSION) return [];
    return sanitizeItems(parsed.items);
  } catch {
    return [];
  }
}

export function writeCart(storage, items) {
  try {
    storage?.setItem(CART_STORAGE_KEY, JSON.stringify({ v: CART_VERSION, items }));
  } catch {
    // Private mode / quota — the in-memory cart still works for this session
  }
}

/* Adds a service, or increases an existing line. Returns
   { items, added, reasonCode, reasonParams, reason } so the caller can toast
   the real outcome instead of claiming success when the cart was full.

   reasonCode is the stable contract — storefront consumers translate it via
   the `cart` catalog (`cart:reasons.<code>` with reasonParams). The Arabic
   `reason` string is kept alongside for backward compatibility only.
   Codes: '' (clean success) | 'partial_add' | 'invalid_service' |
   'max_lines' (params: { max }) | 'line_limit'. */
export function addItem(items, service, quantity = 1) {
  const requested = cleanQuantity(quantity) ?? 1;
  const serviceId = String(service?._id || service?.serviceId || '');
  if (!isObjectId(serviceId)) {
    return { items, added: false, reasonCode: 'invalid_service', reason: 'خدمة غير صالحة' };
  }

  const existing = items.find((i) => i.serviceId === serviceId);
  if (!existing && items.length >= CART_MAX_LINES) {
    return {
      items,
      added: false,
      reasonCode: 'max_lines',
      reasonParams: { max: CART_MAX_LINES },
      reason: `لا يمكن إضافة أكثر من ${CART_MAX_LINES} خدمات مختلفة في سلة واحدة`,
    };
  }

  const units = items.reduce((t, i) => t + i.quantity, 0);
  const alreadyHas = existing?.quantity || 0;
  const perLineCeiling = Math.min(CART_MAX_QTY_PER_LINE, serviceMax(service));
  const room = Math.min(perLineCeiling - alreadyHas, CART_MAX_TOTAL_UNITS - units);
  if (room < 1) {
    return {
      items,
      added: false,
      reasonCode: 'line_limit',
      reason: 'وصلت للحد الأقصى لهذه الخدمة في السلة',
    };
  }

  const delta = Math.min(requested, room);
  const next = existing
    ? items.map((i) => (i.serviceId === serviceId ? { ...i, quantity: i.quantity + delta } : i))
    : [
        ...items,
        {
          serviceId,
          slug: String(service.slug || ''),
          title: String(service.title || ''),
          image: String(service.image || ''),
          quantity: delta,
          priceAmount: Number(service.displayFinalPrice ?? service.priceAmount) || 0,
          currency: String(service.currency || 'usd'),
        },
      ];

  const trimmed = delta < requested;
  return {
    items: next,
    added: true,
    reasonCode: trimmed ? 'partial_add' : '',
    reason: trimmed ? 'أُضيفت الكمية المتاحة فقط' : '',
  };
}

const serviceMax = (service) =>
  service?.allowQuantity ? Math.max(1, Number(service.maxQuantity) || 1) : 1;

/* Sets a line's quantity, clamped to the cart's total-units budget. 0 or less
   removes the line — the stepper's "−" at 1 should empty it, not stick. */
export function setItemQuantity(items, serviceId, quantity) {
  const n = Number(quantity);
  if (!Number.isInteger(n) || n < 1) return removeItem(items, serviceId);

  const others = items.reduce((t, i) => (i.serviceId === serviceId ? t : t + i.quantity), 0);
  const capped = Math.min(n, CART_MAX_QTY_PER_LINE, Math.max(1, CART_MAX_TOTAL_UNITS - others));
  return items.map((i) => (i.serviceId === serviceId ? { ...i, quantity: capped } : i));
}

export const removeItem = (items, serviceId) => items.filter((i) => i.serviceId !== serviceId);

/* Currency switch: the per-line price cache is denominated in the OLD
   currency and cannot be converted client-side — blank it and let the server
   cart preview (which re-prices in the new currency) repopulate the display. */
export function clearPriceCache(items, currency = 'usd') {
  return items.map((i) => ({ ...i, priceAmount: 0, currency: String(currency || 'usd') }));
}

export const totalUnits = (items) => items.reduce((t, i) => t + (Number(i.quantity) || 0), 0);

// The payload shape every cart endpoint expects — ids and quantities only,
// never prices
export const toPreviewItems = (items) =>
  items.map(({ serviceId, quantity }) => ({ serviceId, quantity }));
