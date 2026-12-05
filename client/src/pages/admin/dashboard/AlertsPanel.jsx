import { Link } from 'react-router-dom';
import Ico from '../../../components/admin/Ico';

/* Action-needed panel.

   Every alert is a LINK to the already-filtered view that fixes it — an alert
   that only states a number makes the admin hunt for the matching filter, and
   most give up. Zero-count alerts collapse into one green line instead of
   nine empty rows, so a healthy store reads as healthy at a glance rather
   than as a wall of noise to scroll past. */

const ALERTS = [
  {
    key: 'ordersNeedingReview',
    label: 'طلبات تحتاج مراجعة',
    tone: 'danger',
    to: '/admin/orders?review=1',
  },
  {
    key: 'quotesAwaitingPrice',
    label: 'طلبات بانتظار تسعير',
    tone: 'warn',
    to: '/admin/orders?tab=quote',
  },
  {
    key: 'pendingPayments',
    label: 'طلبات بانتظار الدفع',
    tone: 'warn',
    to: '/admin/orders?tab=pending_payment',
  },
  {
    key: 'paymentFailed',
    label: 'مدفوعات فاشلة أو ملغاة',
    tone: 'muted',
    to: '/admin/orders?tab=failed',
  },
  {
    key: 'pricingIssues',
    label: 'منتجات بمشكلة تسعير',
    tone: 'danger',
    to: '/admin/services?issue=pricing',
  },
  {
    key: 'emptyCategories',
    label: 'تصنيفات بلا منتجات',
    tone: 'muted',
    to: '/admin/categories?filter=empty',
    hint: 'لا تظهر على الرئيسية إطلاقاً',
  },
  {
    key: 'emptySections',
    label: 'أقسام بلا تصنيفات',
    tone: 'muted',
    to: '/admin/categories',
  },
  {
    key: 'categoriesWithoutSection',
    label: 'تصنيفات بلا قسم',
    tone: 'muted',
    to: '/admin/categories?filter=no-section',
    hint: 'تظهر كصفوف مستقلة بدون لافتة',
  },
  {
    key: 'hiddenCategoriesWithServices',
    label: 'تصنيفات مخفية تحتوي منتجات',
    tone: 'warn',
    to: '/admin/categories?filter=hidden',
    hint: 'منتجاتها غير ظاهرة للعملاء',
  },
];

const TONES = {
  danger: 'border-red-500/30 bg-red-500/[0.07] text-red-300 hover:border-red-500/50',
  warn: 'border-amber-500/30 bg-amber-500/[0.07] text-amber-300 hover:border-amber-500/50',
  muted: 'border-white/10 bg-white/[0.02] text-neutral-300 hover:border-white/25',
};

export default function AlertsPanel({ alerts, loading = false, error = '' }) {
  if (loading) {
    return (
      <div className="card">
        <h2 className="mb-4 font-extrabold text-white">تنبيهات وأعمال مطلوبة</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card">
        <h2 className="mb-3 font-extrabold text-white">تنبيهات وأعمال مطلوبة</h2>
        <p className="alert-error">{error}</p>
      </div>
    );
  }

  const active = ALERTS.map((alert) => ({
    ...alert,
    count: Number(alerts?.[alert.key]?.count) || 0,
    items: alerts?.[alert.key]?.items || [],
  })).filter((alert) => alert.count > 0);

  return (
    <div className="card">
      <h2 className="mb-1 font-extrabold text-white">تنبيهات وأعمال مطلوبة</h2>
      <p className="field-hint mb-4">كل تنبيه يفتح القائمة مفلترة عليه مباشرة</p>

      {active.length === 0 ? (
        <p className="alert-ok flex items-center gap-2">
          <Ico name="success" className="h-4 w-4 shrink-0" />
          لا توجد تنبيهات — كل شيء على ما يرام
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {active.map((alert) => (
            <Link
              key={alert.key}
              to={alert.to}
              className={`flex items-center gap-3 rounded-xl border px-4 py-3 transition ${TONES[alert.tone]}`}
            >
              <span className="text-xl font-black" dir="ltr">
                {alert.count}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{alert.label}</span>
                {alert.hint && (
                  <span className="block text-[11px] opacity-70">{alert.hint}</span>
                )}
                {/* Naming the first offenders saves a round trip for the
                    common case of one or two problem records */}
                {alert.items.length > 0 && (
                  <span className="block truncate text-[11px] opacity-60">
                    {alert.items
                      .slice(0, 3)
                      .map((item) => item.title || item.name || item.orderNumber)
                      .filter(Boolean)
                      .join(' · ')}
                    {alert.count > 3 ? ' …' : ''}
                  </span>
                )}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
