/* System chat-message localization. The server stores every system message
   with an Arabic `body` (backward-compatible source of truth) PLUS a machine
   `systemCode` + `systemParams`; the storefront renders known codes from the
   ACTIVE storefront language and falls back to the body for everything else.

   Codes produced today (server/lib/chat.js + lib/orderTickets.js):
     order_received     — params { orderNumber, label, amount, currency }
                          (amount 0 = quote flow → the no-amount template)
     payment_confirmed  — params { orderNumber }

   Pure (t injected) so it is testable without mounting the chat component.
   Output is always a plain string rendered as a React text node — params are
   coerced to strings (never objects/HTML) and every template variable gets a
   default, so no raw {{placeholder}}, undefined or [object Object] can leak. */

const KNOWN_CODES = {
  order_received: (p) =>
    Number(p.amount) > 0 ? 'chat.system.orderReceivedAmount' : 'chat.system.orderReceived',
  payment_confirmed: () => 'chat.system.paymentConfirmed',
};

// Only primitive params survive, as strings; anything else becomes ''.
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

export function chatMessageText(message, t) {
  const code = message?.systemCode;
  if (!code) return message?.body ?? '';

  const pickKey = KNOWN_CODES[code];
  if (!pickKey) return message?.body || t('chat.system.generic');

  const params = {
    orderNumber: '',
    label: '',
    amount: '',
    currency: '',
    ...sanitizeParams(message?.systemParams),
  };
  return t(pickKey(params), params);
}
