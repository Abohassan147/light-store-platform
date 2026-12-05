import { Link } from 'react-router-dom';
import DonutChart from '../../../components/admin/charts/DonutChart';
import { money, count } from './format';

/* Best-selling products and categories for the selected period.

   Products use horizontal bars rather than a second donut: eight slices of
   similar size are unrankable, while bars sorted by length are read at a
   glance — and the label has room to sit beside its own bar.

   Both panels note that the names come from the ORDER SNAPSHOT
   (serviceSnapshot), not from the live catalog. That is deliberate on the
   data side: a deleted product still reports its sales honestly. The
   consequence is that a renamed category appears under both its old and new
   name, so the panel says so instead of pretending the history is clean. */

function BarRow({ label, value, max, orders, currency, to }) {
  const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  const content = (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm text-neutral-200">{label}</span>
        <span className="shrink-0 text-xs font-bold text-neutral-300" dir="ltr">
          {money(value, currency)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full rounded-full bg-gradient-to-l from-gold-dark to-gold-light"
            style={{ width: `${width}%` }}
          />
        </div>
        <span className="shrink-0 text-[11px] text-neutral-600" dir="ltr">
          {count(orders)}
        </span>
      </div>
    </>
  );

  return (
    <li>
      {to ? (
        <Link to={to} className="block rounded-lg p-1.5 transition hover:bg-white/5">
          {content}
        </Link>
      ) : (
        <div className="p-1.5">{content}</div>
      )}
    </li>
  );
}

export default function TopSellers({ services = [], categories = [], currency = 'usd' }) {
  const maxService = Math.max(0, ...services.map((s) => Number(s.netRevenue) || 0));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card">
        <h2 className="mb-1 font-extrabold text-white">أفضل المنتجات مبيعاً</h2>
        <p className="field-hint mb-3">حسب صافي الإيراد في الفترة المحددة · الرقم الصغير = عدد الطلبات</p>

        {services.length === 0 ? (
          <p className="py-8 text-center text-sm text-neutral-600">لا توجد مبيعات في هذه الفترة</p>
        ) : (
          <ul className="space-y-2">
            {services.map((service) => (
              <BarRow
                key={service.serviceId || service.title}
                label={service.title}
                value={service.netRevenue}
                orders={service.orders}
                max={maxService}
                currency={currency}
                // Deep-links straight into the product drawer. Omitted when the
                // product no longer exists — the row still reports its sales.
                to={service.serviceId ? `/admin/services?edit=${service.serviceId}` : ''}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h2 className="mb-1 font-extrabold text-white">أفضل التصنيفات</h2>
        <p className="field-hint mb-3">
          الأسماء مأخوذة من نسخة الطلب وقت الشراء — التصنيف الذي أُعيدت تسميته يظهر باسميه.
        </p>

        <DonutChart
          items={categories.map((category) => ({
            label: category.name,
            value: Number(category.netRevenue) || 0,
          }))}
          formatValue={(v) => money(v, currency)}
        />
      </div>
    </div>
  );
}
