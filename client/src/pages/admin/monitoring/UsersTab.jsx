import api from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import DataToolbar from '../../../components/admin/DataToolbar';
import FilterChips from '../../../components/admin/FilterChips';
import Pagination from '../../../components/admin/Pagination';
import EmptyState from '../../../components/EmptyState';
import Ico from '../../../components/admin/Ico';
import {
  badgeClass,
  cleanParams,
  formatDateTime,
  userStatusMeta,
} from '../../../lib/monitoring';
import { count, money } from '../dashboard/format';
import UserDrawer from './UserDrawer';

/* Users table: server-side search/filter/sort/pagination
   (GET /admin/monitoring/users). Row click opens the user drawer via ?user=
   so a specific account view is linkable and Back closes it. */

const ROLE_OPTIONS = [
  { value: '', label: 'كل الرتب' },
  { value: 'customer', label: 'عميل' },
  { value: 'admin', label: 'أدمن (قاعدة البيانات)' },
];
const STATUS_OPTIONS = [
  { value: '', label: 'كل الحالات' },
  { value: 'active', label: 'نشط' },
  { value: 'suspended', label: 'موقوف مؤقتاً' },
  { value: 'blocked', label: 'محظور' },
];
const VERIFIED_OPTIONS = [
  { value: '', label: 'التوثيق: الكل' },
  { value: 'yes', label: 'بريد موثّق' },
  { value: 'no', label: 'غير موثّق' },
];
const ORDERS_OPTIONS = [
  { value: '', label: 'الطلبات: الكل' },
  { value: 'yes', label: 'لديهم طلبات' },
  { value: 'no', label: 'بدون طلبات' },
];
const SECURITY_OPTIONS = [
  { value: '', label: 'الأمان: الكل' },
  { value: 'yes', label: 'لديهم أحداث أمنية' },
];

const FILTER_LABELS = {
  role: (v) => ROLE_OPTIONS.find((o) => o.value === v)?.label,
  status: (v) => STATUS_OPTIONS.find((o) => o.value === v)?.label,
  verified: (v) => VERIFIED_OPTIONS.find((o) => o.value === v)?.label,
  hasOrders: (v) => ORDERS_OPTIONS.find((o) => o.value === v)?.label,
  security: (v) => SECURITY_OPTIONS.find((o) => o.value === v)?.label,
  regFrom: (v) => `التسجيل من ${v}`,
  regTo: (v) => `التسجيل إلى ${v}`,
};

export default function UsersTab({ params, setParam, setParamsBulk, superAdmin }) {
  const q = params.get('q') || '';
  const role = params.get('role') || '';
  const status = params.get('status') || '';
  const verified = params.get('verified') || '';
  const hasOrders = params.get('hasOrders') || '';
  const security = params.get('security') || '';
  const regFrom = params.get('regFrom') || '';
  const regTo = params.get('regTo') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const sort = params.get('sort') || 'createdAt';
  const dir = params.get('dir') || 'desc';
  const openUserId = params.get('user') || '';

  const users = useResource(
    () =>
      api
        .get('/admin/monitoring/users', {
          params: cleanParams({ q, role, status, verified, hasOrders, security, regFrom, regTo, page, sort, dir }),
        })
        .then(({ data }) => data),
    [q, role, status, verified, hasOrders, security, regFrom, regTo, page, sort, dir]
  );

  const chips = Object.entries({ role, status, verified, hasOrders, security, regFrom, regTo })
    .filter(([, value]) => value)
    .map(([key, value]) => ({
      key,
      label: FILTER_LABELS[key]?.(value) || value,
      onClear: () => setParam(key, ''),
    }));

  const sortBtn = (field, label) => (
    <button
      type="button"
      className="inline-flex items-center gap-1 font-bold"
      onClick={() =>
        setParamsBulk({ sort: field, dir: sort === field && dir === 'desc' ? 'asc' : 'desc' })
      }
    >
      {label}
      {sort === field && <Ico name={dir === 'asc' ? 'up' : 'down'} className="h-3 w-3" />}
    </button>
  );

  const items = users.data?.items || [];

  return (
    <div>
      <DataToolbar
        search={q}
        onSearchChange={(value) => setParam('q', value, { replace: true })}
        placeholder="بحث بالاسم أو البريد أو المعرف أو Discord ID أو رقم طلب (LS-…)"
        filters={[
          { key: 'role', label: 'الرتبة', value: role, options: ROLE_OPTIONS, onChange: (v) => setParam('role', v) },
          { key: 'status', label: 'الحالة', value: status, options: STATUS_OPTIONS, onChange: (v) => setParam('status', v) },
          { key: 'verified', label: 'التوثيق', value: verified, options: VERIFIED_OPTIONS, onChange: (v) => setParam('verified', v) },
          { key: 'hasOrders', label: 'الطلبات', value: hasOrders, options: ORDERS_OPTIONS, onChange: (v) => setParam('hasOrders', v) },
          { key: 'security', label: 'الأمان', value: security, options: SECURITY_OPTIONS, onChange: (v) => setParam('security', v) },
        ]}
        right={
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              className="input-sm !w-auto"
              dir="ltr"
              aria-label="تاريخ التسجيل من"
              value={regFrom}
              onChange={(e) => setParam('regFrom', e.target.value)}
            />
            <input
              type="date"
              className="input-sm !w-auto"
              dir="ltr"
              aria-label="تاريخ التسجيل إلى"
              value={regTo}
              onChange={(e) => setParam('regTo', e.target.value)}
            />
          </div>
        }
      />

      <FilterChips chips={chips} onClearAll={() => setParamsBulk(Object.fromEntries(chips.map((c) => [c.key, ''])))} />

      {users.error && <p className="alert alert-error mb-4">{users.error}</p>}

      {users.loading && !users.data ? (
        <div className="h-64 animate-pulse rounded-xl bg-white/5" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ico name="emptySearch" />}
          title="لا يوجد مستخدمون مطابقون"
          description="جرّب تعديل البحث أو مسح الفلاتر النشطة"
        />
      ) : (
        <div className="table-wrap">
          <table className="table-admin">
            <thead>
              <tr>
                <th>المستخدم</th>
                <th>البريد</th>
                <th>الرتبة</th>
                <th>الحالة</th>
                <th>الطلبات</th>
                <th>الإنفاق</th>
                <th>جلسات</th>
                <th>{sortBtn('lastLoginAt', 'آخر دخول')}</th>
                <th>{sortBtn('createdAt', 'التسجيل')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((user) => {
                const statusMeta = userStatusMeta(user.status);
                return (
                  <tr
                    key={user._id}
                    className="cursor-pointer"
                    onClick={() => setParam('user', user._id)}
                  >
                    <td>
                      <div className="min-w-0">
                        <p className="truncate font-bold text-white">
                          {user.globalName || user.username || '—'}
                        </p>
                        {user.discordId && (
                          <p className="truncate text-xs text-neutral-500" dir="ltr">
                            @{user.username} · {user.discordId}
                          </p>
                        )}
                      </div>
                    </td>
                    <td dir="ltr" className="text-start">
                      <span className="text-neutral-300">{user.email || '—'}</span>
                      {user.emailVerified && (
                        <Ico name="check" className="ms-1 inline h-3.5 w-3.5 text-emerald-400" label="بريد موثّق" />
                      )}
                    </td>
                    <td>
                      <span className={user.role === 'admin' ? 'badge badge-gold' : 'badge badge-muted'}>
                        {user.role === 'admin' ? 'أدمن' : 'عميل'}
                      </span>
                    </td>
                    <td>
                      <span className={badgeClass(statusMeta.tone)}>{statusMeta.label}</span>
                    </td>
                    <td dir="ltr" className="text-start">{count(user.ordersCount)}</td>
                    <td dir="ltr" className="text-start">{money(user.totalSpent, 'usd')}</td>
                    <td dir="ltr" className="text-start">
                      {count(user.activeSessions)}
                      {user.securityEvents > 0 && (
                        <span className="ms-1 badge badge-warn" title="أحداث أمنية مسجلة">
                          {count(user.securityEvents)}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">
                      {formatDateTime(user.lastLoginAt)}
                    </td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">
                      {formatDateTime(user.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        page={users.data?.page || 1}
        pages={users.data?.pages || 1}
        total={users.data?.total}
        onPage={(next) => setParam('page', String(next))}
      />

      <UserDrawer
        userId={openUserId}
        superAdmin={superAdmin}
        onClose={() => setParam('user', '')}
        onChanged={() => users.reload()}
      />
    </div>
  );
}
