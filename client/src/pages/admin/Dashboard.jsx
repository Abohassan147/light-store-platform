import { Link } from 'react-router-dom';
import api from '../../api/axios';
import PageHeader from '../../components/admin/PageHeader';
import StatCard from '../../components/admin/StatCard';
import useResource from '../../components/admin/useResource';
import useAdminPrefs from '../../components/admin/useAdminPrefs';
import LineChart from '../../components/admin/charts/LineChart';
import BarChart from '../../components/admin/charts/BarChart';
import RangePicker from './dashboard/RangePicker';
import FinancialSummary from './dashboard/FinancialSummary';
import TopSellers from './dashboard/TopSellers';
import AlertsPanel from './dashboard/AlertsPanel';
import { money, count, bucketLabel } from './dashboard/format';

/* Admin overview.

   Three INDEPENDENT fetches. The previous version did
   `if (!stats) return <Loader/>`, so one slow query blanked the entire page —
   including the alerts, which are the part an admin actually needs when
   something is wrong. Now each region renders, loads and fails on its own. */

const catalogCards = [
  { key: 'totalServices', label: 'إجمالي المنتجات', to: '/admin/services' },
  { key: 'availableServices', label: 'منتجات متاحة', to: '/admin/services?status=available' },
  { key: 'unavailableServices', label: 'منتجات غير متاحة', to: '/admin/services?status=unavailable' },
  { key: 'featuredServices', label: 'منتجات مميزة', to: '/admin/services?status=featured' },
  { key: 'totalCategories', label: 'التصنيفات', to: '/admin/categories' },
  { key: 'totalPortfolio', label: 'الأعمال المعروضة', to: '/admin/portfolio' },
];

function deltaOf(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  // null → the tile renders "—" instead of a meaningless +∞%
  if (prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

export default function Dashboard() {
  const [prefs, setPref] = useAdminPrefs();
  const range = prefs.dashboardRange || '30d';

  const stats = useResource(() => api.get('/admin/stats').then(({ data }) => data), []);
  const analytics = useResource(
    () => api.get('/admin/analytics', { params: { range } }).then(({ data }) => data),
    [range]
  );
  const alerts = useResource(() => api.get('/admin/alerts').then(({ data }) => data), []);

  const a = analytics.data;
  const totals = a?.totals || {};
  const previous = a?.previousTotals || {};
  const currency = a?.currency || 'usd';
  const fm = (v) => money(v, currency);

  return (
    <div>
      <PageHeader
        title="نظرة عامة"
        subtitle="أداء المتجر خلال الفترة المحددة، مقارنةً بالفترة السابقة لها مباشرةً"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/admin/analytics-guide" className="btn-ghost">
              كيف تُحسب هذه الأرقام؟
            </Link>
            <RangePicker
              value={range}
              onChange={(next) => setPref('dashboardRange', next)}
              timezone={a?.timezone}
              disabled={analytics.loading}
            />
          </div>
        }
      />

      {analytics.error && <p className="alert-error mb-4">{analytics.error}</p>}

      {/* KPI row */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          loading={analytics.loading && !a}
          label="صافي الإيرادات"
          value={fm(totals.netRevenue)}
          delta={deltaOf(totals.netRevenue, previous.netRevenue)}
          tone="gold"
          hint="بعد خصم المبالغ المستردة"
        />
        <StatCard
          loading={analytics.loading && !a}
          label="الطلبات المدفوعة"
          value={count(totals.paidOrders)}
          delta={deltaOf(totals.paidOrders, previous.paidOrders)}
        />
        <StatCard
          loading={analytics.loading && !a}
          label="متوسط قيمة الطلب"
          value={fm(totals.aov)}
          delta={deltaOf(totals.aov, previous.aov)}
        />
        <StatCard
          loading={analytics.loading && !a}
          label="بانتظار الدفع"
          value={fm(totals.pendingAmount)}
          tone="warn"
          hint="ليست إيرادات — بانتظار تأكيد الدفع"
          to="/admin/orders?tab=pending_payment"
        />
      </div>

      {/* Charts */}
      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-extrabold text-white">الإيرادات عبر الوقت</h2>
          {analytics.loading && !a ? (
            <div className="h-56 animate-pulse rounded-xl bg-white/5" />
          ) : (
            <LineChart
              series={a?.series || []}
              previousSeries={a?.previousSeries || []}
              valueKey="revenue"
              label="صافي الإيرادات"
              formatValue={fm}
              formatKey={bucketLabel}
            />
          )}
        </div>

        <div className="card">
          <h2 className="mb-3 font-extrabold text-white">الطلبات عبر الوقت</h2>
          {analytics.loading && !a ? (
            <div className="h-56 animate-pulse rounded-xl bg-white/5" />
          ) : (
            <BarChart
              series={a?.series || []}
              totalKey="orders"
              partKey="paidOrders"
              totalLabel="طلبات"
              partLabel="مدفوعة"
              formatKey={bucketLabel}
            />
          )}
        </div>
      </div>

      <div className="mb-6">
        <AlertsPanel alerts={alerts.data} loading={alerts.loading} error={alerts.error} />
      </div>

      {a && (
        <div className="mb-6">
          <FinancialSummary totals={totals} previousTotals={previous} currency={currency} />
        </div>
      )}

      <div className="mb-6">
        <TopSellers
          services={a?.topServices || []}
          categories={a?.topCategories || []}
          currency={currency}
        />
      </div>

      {/* All-time catalog counters — not affected by the range picker */}
      <h2 className="mb-3 font-extrabold text-white">الكتالوج</h2>
      {stats.error ? (
        <p className="alert-error">{stats.error}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {catalogCards.map((card) => (
            <StatCard
              key={card.key}
              loading={stats.loading && !stats.data}
              label={card.label}
              value={count(stats.data?.[card.key])}
              to={card.to}
            />
          ))}
        </div>
      )}
    </div>
  );
}
