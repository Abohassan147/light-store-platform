/* Mirrors server/lib/cartLimits.js — the SERVER is authoritative and re-checks
   every one of these. They exist here so the UI can clamp a stepper and warn
   the admin before a round trip, exactly like MIN_PAYABLE/MAX_PAYABLE in
   serviceForm.js. Keep the two files in sync. */

export const CART_MAX_LINES = 10;
export const CART_MAX_QTY_PER_LINE = 25;
export const CART_MAX_TOTAL_UNITS = 50;
