import { useTranslation } from 'react-i18next';

// Stock urgency badge, fed by the public `stock` shape the API derives
// (lib/stock.js publicStock): silent for untracked/plentiful stock, gold
// "متبقي N فقط" under the low-stock threshold, red "نفذت الكمية" at zero.
// The exact number only ever exists in the payload when it is low — the raw
// counters never reach the client.
export default function StockBadge({ stock, className = '' }) {
  const { t } = useTranslation('common');
  if (!stock?.enabled) return null;

  if (!stock.inStock) {
    return (
      <span className={`badge bg-red-500/10 text-red-400 ring-1 ring-red-500/30 ${className}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
        {t('stock.soldOut')}
      </span>
    );
  }

  if (stock.lowStock && stock.remaining != null) {
    return (
      <span className={`badge bg-gold/10 text-gold ring-1 ring-gold/30 ${className}`}>
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold" />
        {t('stock.left', { count: stock.remaining })}
      </span>
    );
  }

  return null;
}
