// Hard ceilings — the limits NOTHING can exceed, not even an admin.
//
// These are deliberately code constants rather than SiteSettings values: each
// one protects an infrastructure invariant, not a business policy.
//   · cart size    → a Discord ticket embed caps at 25 fields / 1024 chars per
//                    field / 6000 total, and one order ticket lists every item
//   · cart amount  → reuses MAX_PAYABLE_AMOUNT (lib/pricing.js); the store has
//                    exactly one "this is absurd" money ceiling, not two
//   · abuse caps   → an admin may LOOSEN the tunables in SiteSettings.abuseLimits,
//                    but resolveAbuseLimits (lib/abuseLimits.js) clamps every
//                    value to the ceilings here, so a fat-fingered 5000 in the
//                    settings form can never disable the protection
//
// Mirrored (values only) in client/src/lib/cartLimits.js for instant UI
// feedback — the server stays authoritative.

// --- Cart shape ---
export const CART_MAX_LINES = 10; // distinct services in one cart
export const CART_MAX_QTY_PER_LINE = 25; // units of a single service
export const CART_MAX_TOTAL_UNITS = 50; // Σ quantity across the whole cart

// --- Abuse-limit ceilings (upper bound for the admin-tunable settings) ---
export const MAX_OPEN_TICKETS_CEILING = 10;
export const MAX_PENDING_ORDERS_CEILING = 20;
export const ORDER_COOLDOWN_MAX_SECONDS = 3600;
export const MAX_ORDERS_PER_DAY_CEILING = 100;
