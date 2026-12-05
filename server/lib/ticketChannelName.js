// Central helper for order-ticket channel names.
//
// Format: <kind>-<year>-<seq>[-<service-slug>] where kind is 'quote' for
// tickets opened before pricing/payment and 'order' for tickets opened after
// a verified payment — e.g. quote-2026-123-تصميم-شعار or
// order-2026-123-full-discord-server-setup. The kind is decided by the
// CALLER (lib/orderTickets.js ensureOrderTicket) and never re-derived from
// payment state, so a quote-* channel keeps its name even after the order is
// paid. The numeric prefix comes from the order number (LS-2026-000123) and
// always survives truncation; the service slug keeps the old rules: Arabic
// and Latin letters only, digits stripped, Latin lowercased. Uniqueness is
// not required — Discord allows duplicate channel names — but the order
// number makes each name unique in practice.

export const DISCORD_CHANNEL_NAME_MAX = 100;

// One slug part → lowercase, digits of any script removed, anything that is
// not an Arabic/Latin letter collapsed into single dashes, edges trimmed
const sanitizePart = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/\p{Nd}/gu, '')
    .replace(/[^\p{Script=Arabic}\p{Script=Latin}]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

// LS-2026-000123 → { year: '2026', seq: '123' }; anything else → null
const parseOrderNumber = (orderNumber) => {
  const m = /^LS-(\d{4})-0*(\d+)$/.exec(String(orderNumber || '').trim());
  return m ? { year: m[1], seq: m[2] } : null;
};

export function buildOrderTicketChannelName({ kind, orderNumber, serviceName }) {
  const prefix = kind === 'order' ? 'order' : 'quote';
  const parsed = parseOrderNumber(orderNumber);
  // An unparsable order number falls back to its digits-only form so the
  // channel still carries SOME identifier instead of silently dropping it
  const numberPart = parsed
    ? `${parsed.year}-${parsed.seq}`
    : String(orderNumber || '').replace(/[^0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const base = numberPart ? `${prefix}-${numberPart}` : prefix;

  const slug = sanitizePart(serviceName);
  if (!slug) return base;

  // The numeric prefix always survives the cap; only the slug is truncated.
  // Code-point-safe slice (never splits a surrogate pair), then re-trim.
  const room = DISCORD_CHANNEL_NAME_MAX - base.length - 1;
  if (room <= 0) return base;
  const cutSlug = [...slug].slice(0, room).join('').replace(/-+$/, '');
  return cutSlug ? `${base}-${cutSlug}` : base;
}
