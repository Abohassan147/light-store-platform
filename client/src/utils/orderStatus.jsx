import { useTranslation } from 'react-i18next';

/* The plain-object exports below stay Arabic — the admin screens import them
   directly and must keep rendering Arabic (admin routes always resolve the
   Arabic tree anyway). Storefront pages use the locale-aware variants further
   down (useOrderStatusLabels / copyOrderMessageLocalized), whose Arabic
   catalog values are byte-identical to these maps. */
export const statusLabels = {
  quote_requested: 'بانتظار التسعير',
  pending_payment: 'بانتظار الدفع',
  paid: 'مدفوع',
  in_progress: 'قيد التنفيذ',
  delivered: 'تم التسليم',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  refunded: 'مسترد',
  payment_failed: 'فشل الدفع',
  abandoned: 'مُغلق مؤقتًا',
};

export const paymentLabels = {
  not_required: 'غير مطلوب',
  pending: 'بانتظار الدفع',
  paid: 'مدفوع',
  failed: 'فشل الدفع',
  cancelled: 'ملغي',
  refunded: 'مسترد',
};

export const statusColors = {
  quote_requested: 'bg-sky-500/10 text-sky-400 ring-sky-500/30',
  pending_payment: 'bg-amber-500/10 text-amber-400 ring-amber-500/30',
  paid: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30',
  in_progress: 'bg-gold/10 text-gold ring-gold/30',
  delivered: 'bg-violet-500/10 text-violet-400 ring-violet-500/30',
  completed: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30',
  cancelled: 'bg-red-500/10 text-red-400 ring-red-500/30',
  refunded: 'bg-neutral-500/10 text-neutral-400 ring-neutral-500/30',
  payment_failed: 'bg-red-500/10 text-red-400 ring-red-500/30',
  abandoned: 'bg-orange-500/10 text-orange-400 ring-orange-500/30',
};

export const paymentColors = {
  paid: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30',
  pending: 'bg-amber-500/10 text-amber-400 ring-amber-500/30',
  failed: 'bg-red-500/10 text-red-400 ring-red-500/30',
  cancelled: 'bg-red-500/10 text-red-400 ring-red-500/30',
  not_required: 'bg-sky-500/10 text-sky-400 ring-sky-500/30',
  refunded: 'bg-neutral-500/10 text-neutral-400 ring-neutral-500/30',
};

/* Locale-aware labels for the storefront. Unknown values render raw, exactly
   like the `|| status` fallback of the plain maps. */
export function useOrderStatusLabels() {
  const { t } = useTranslation('account');
  return {
    statusLabel: (status) => (statusLabels[status] ? t(`orderStatus.${status}`) : status),
    paymentLabel: (paymentStatus) =>
      paymentLabels[paymentStatus] ? t(`paymentStatus.${paymentStatus}`) : paymentStatus,
  };
}

// Catalog key paths for consumers that need the key rather than the text
export const statusKey = (status) =>
  statusLabels[status] ? `account:orderStatus.${status}` : null;
export const paymentKey = (paymentStatus) =>
  paymentLabels[paymentStatus] ? `account:paymentStatus.${paymentStatus}` : null;

export function StatusBadge({ status }) {
  const { statusLabel } = useOrderStatusLabels();
  return (
    <span className={`badge ring-1 ${statusColors[status] || statusColors.refunded}`}>
      {statusLabel(status)}
    </span>
  );
}

export function PaymentBadge({ paymentStatus }) {
  const { paymentLabel } = useOrderStatusLabels();
  return (
    <span className={`badge ring-1 ${paymentColors[paymentStatus] || paymentColors.refunded}`}>
      {paymentLabel(paymentStatus)}
    </span>
  );
}

/* The Discord link an order page may safely offer. order.discordTicketUrl is
   either the PRIVATE ticket channel (deleted from Discord the moment the
   ticket is closed — ticketClosedAt) or a creation-time snapshot of the
   settings ticket room (which an admin may have since replaced). So the
   stored URL is only trusted while its private channel is provably open;
   everything else falls back to the CURRENT settings room. Returns '' when
   there is nowhere valid to send the customer. */
export function orderTicketUrl(order, settings = {}) {
  if (!order) return '';
  const hasOpenTicket =
    order.discordTicketChannelId && !order.ticketClosedAt && order.discordTicketUrl;
  return hasOpenTicket ? order.discordTicketUrl : settings.discordTicketUrl || '';
}

// Kept Arabic-only for admin callers (customer copy-to-clipboard text)
export function copyOrderMessage(order) {
  return `رقم الطلب: ${order.orderNumber} - الخدمة: ${order.serviceSnapshot?.title || ''}`;
}

// Storefront variant — caller passes its own `t` so the text follows the page locale
export function copyOrderMessageLocalized(t, order) {
  return t('account:copyMessage', {
    orderNumber: order.orderNumber,
    service: order.serviceSnapshot?.title || '',
  });
}

/* Visual order journey — display only, derived from the existing status
   values. Labels live in the `account` catalog (orderProgress.*). */
const progressSteps = ['received', 'payment', 'in_progress', 'delivered', 'completed'];

// Index of the step the order is currently AT (completed steps are those before it)
const statusToStep = {
  quote_requested: 1,
  pending_payment: 1,
  payment_failed: 1,
  paid: 2,
  in_progress: 2,
  delivered: 3,
  completed: 5,
};

export function OrderProgress({ status }) {
  const { t } = useTranslation('account');
  // Terminal states that don't fit the happy path get no timeline
  if (status === 'cancelled' || status === 'refunded' || status === 'abandoned') return null;
  const current = statusToStep[status] ?? 1;

  return (
    <ol className="flex items-start" aria-label={t('orderProgress.aria')}>
      {progressSteps.map((step, i) => {
        const done = i < current || status === 'completed';
        const active = i === current && status !== 'completed';
        return (
          <li key={step} className="relative flex flex-1 flex-col items-center text-center">
            {i < progressSteps.length - 1 && (
              <span
                className={`absolute end-[-50%] top-3 h-0.5 w-full ${
                  i < current ? 'bg-gold/60' : 'bg-white/10'
                }`}
              />
            )}
            <span
              className={`relative z-10 flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black transition ${
                done
                  ? 'bg-gradient-to-l from-gold-dark to-gold text-night'
                  : active
                    ? 'border-2 border-gold bg-night text-gold shadow-gold'
                    : 'border border-white/15 bg-coal text-neutral-600'
              }`}
            >
              {done ? '✓' : i + 1}
            </span>
            <span
              className={`mt-2 text-[10px] font-bold leading-tight sm:text-xs ${
                done ? 'text-gold' : active ? 'text-white' : 'text-neutral-600'
              }`}
            >
              {t(`orderProgress.${step}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
