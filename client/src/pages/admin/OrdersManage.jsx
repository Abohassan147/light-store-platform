import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { StatusBadge, PaymentBadge, statusLabels, paymentLabels } from '../../utils/orderStatus';
import { orderItemsLabel, isCartOrder } from '../../utils/orderItems';
import { formatMoney } from '../../utils/money';

// One orders collection — the tabs are pure filters, mirrored on the backend
const TABS = [
  { key: 'all', label: 'كل الطلبات' },
  { key: 'paid', label: 'مدفوعة' },
  { key: 'pending_payment', label: 'بانتظار الدفع' },
  { key: 'failed', label: 'فشل/ملغية/مستردة' },
  { key: 'quote', label: 'طلبات حسب الطلب' },
  { key: 'in_progress', label: 'قيد التنفيذ' },
  { key: 'completed', label: 'مكتملة' },
];

export default function OrdersManage() {
  const [orders, setOrders] = useState(null);
  const [services, setServices] = useState([]);
  const [meta, setMeta] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState({
    tab: searchParams.get('tab') || 'all',
    status: searchParams.get('status') || '',
    paymentStatus: searchParams.get('paymentStatus') || '',
    service: '',
    dateFrom: '',
    dateTo: '',
    search: '',
  });
  const [error, setError] = useState('');

  const load = () => {
    const params = Object.fromEntries(
      Object.entries(filters).filter(([k, v]) => v && !(k === 'tab' && v === 'all'))
    );
    Promise.all([
      api.get('/admin/orders', { params }),
      api.get('/services'),
      api.get('/admin/orders/meta'),
    ])
      .then(([ordersRes, servicesRes, metaRes]) => {
        setOrders(ordersRes.data);
        setServices(servicesRes.data);
        setMeta(metaRes.data);
      })
      .catch(() => setError('تعذر تحميل الطلبات'));
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [filters]);

  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));

  const setTab = (tab) => {
    // Switching tabs clears status/paymentStatus so filters never contradict the tab
    setFilters((f) => ({ ...f, tab, status: '', paymentStatus: '' }));
    setSearchParams(tab === 'all' ? {} : { tab }, { replace: true });
  };

  if (error) return <p className="text-red-400">{error}</p>;

  return (
    <div>
      <h1 className="mb-6 text-2xl font-black text-white">إدارة الطلبات</h1>

      {/* Tabs */}
      <div className="mb-6 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-xl border px-4 py-2 text-sm font-bold transition ${
              filters.tab === t.key
                ? 'border-gold/60 bg-gold/10 text-gold'
                : 'border-white/10 text-neutral-400 hover:border-gold/30 hover:text-gold'
            }`}
          >
            {t.label}
            {meta && (
              <span className="ms-2 rounded-full bg-white/5 px-2 py-0.5 text-xs" dir="ltr">
                {meta[t.key] ?? 0}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="card mb-6 grid gap-3 !p-4 sm:grid-cols-2 lg:grid-cols-6">
        <input
          type="search"
          className="input !py-2 text-sm sm:col-span-2"
          placeholder="بحث: رقم الطلب / العميل / الخدمة"
          value={filters.search}
          onChange={(e) => set('search', e.target.value)}
        />
        <select className="input !py-2 text-sm" value={filters.status} onChange={(e) => set('status', e.target.value)}>
          <option value="">كل الحالات</option>
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <select className="input !py-2 text-sm" value={filters.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value)}>
          <option value="">كل حالات الدفع</option>
          {Object.entries(paymentLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <select className="input !py-2 text-sm" value={filters.service} onChange={(e) => set('service', e.target.value)}>
          <option value="">كل الخدمات</option>
          {services.map((s) => (
            <option key={s._id} value={s._id}>{s.title}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <input type="date" className="input !py-2 text-sm" value={filters.dateFrom} onChange={(e) => set('dateFrom', e.target.value)} />
          <input type="date" className="input !py-2 text-sm" value={filters.dateTo} onChange={(e) => set('dateTo', e.target.value)} />
        </div>
      </div>

      {!orders ? (
        <Loader />
      ) : orders.length === 0 ? (
        <EmptyState icon="📋" title="لا توجد طلبات مطابقة" description="جرّب تغيير الفلاتر" />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/5">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-white/5 bg-coal text-start text-xs text-neutral-400">
                <th className="px-4 py-3 text-start font-bold">رقم الطلب</th>
                <th className="px-4 py-3 text-start font-bold">العميل</th>
                <th className="px-4 py-3 text-start font-bold">الخدمة</th>
                <th className="px-4 py-3 text-start font-bold">طريقة الدفع</th>
                <th className="px-4 py-3 text-start font-bold">حالة الدفع</th>
                <th className="px-4 py-3 text-start font-bold">حالة الطلب</th>
                <th className="px-4 py-3 text-start font-bold">المبلغ</th>
                <th className="px-4 py-3 text-start font-bold">التاريخ</th>
                <th className="px-4 py-3 text-start font-bold">تاريخ الدفع</th>
                <th className="px-4 py-3 text-start font-bold"></th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order._id} className="border-b border-white/5 transition hover:bg-white/[0.02]">
                  <td className="px-4 py-3 font-black text-gold" dir="ltr">{order.orderNumber}</td>
                  <td className="px-4 py-3 text-neutral-300">
                    {order.user?.globalName || order.user?.username || '—'}
                  </td>
                  <td className="max-w-44 truncate px-4 py-3 text-neutral-300">
                    {isCartOrder(order) && (
                      <span className="me-1.5 text-gold" title="طلب متعدد الخدمات">
                        🛒
                      </span>
                    )}
                    {orderItemsLabel(order)}
                  </td>
                  <td className="px-4 py-3 text-neutral-400" dir="ltr">
                    {order.paymentProvider === 'stripe' ? 'Stripe' : 'تذكرة'}
                  </td>
                  <td className="px-4 py-3"><PaymentBadge paymentStatus={order.paymentStatus} /></td>
                  <td className="px-4 py-3"><StatusBadge status={order.status} /></td>
                  <td className="px-4 py-3 text-neutral-300" dir="ltr">
                    {order.amount > 0 ? formatMoney(order.amount, order.currency) : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {new Date(order.createdAt).toLocaleDateString('ar-EG')}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {order.paidAt ? new Date(order.paidAt).toLocaleDateString('ar-EG') : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      to={`/admin/orders/${order._id}`}
                      className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold"
                    >
                      إدارة
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
