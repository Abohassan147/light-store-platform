import api from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import DataToolbar from '../../../components/admin/DataToolbar';
import FilterChips from '../../../components/admin/FilterChips';
import Pagination from '../../../components/admin/Pagination';
import EmptyState from '../../../components/EmptyState';
import Drawer from '../../../components/admin/Drawer';
import Ico from '../../../components/admin/Ico';
import {
  badgeClass,
  cleanParams,
  eventTypeLabel,
  formatBytes,
  formatDateTime,
  formatDuration,
  severityMeta,
  statusBadgeClass,
} from '../../../lib/monitoring';
import { count } from '../dashboard/format';
import RangeButtons from './RangeButtons';

/* API request log: server-side filtered/paginated (GET /admin/monitoring/
   requests). Row click opens the details drawer via ?req=<requestId> — the
   id an admin got from a customer report or the X-Request-Id header. */

const METHOD_OPTIONS = [
  { value: '', label: 'كل الطرق' },
  ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m })),
];
const CLASS_OPTIONS = [
  { value: '', label: 'كل الرموز' },
  { value: '2xx', label: '2xx نجاح' },
  { value: '3xx', label: '3xx تحويل' },
  { value: '4xx', label: '4xx خطأ عميل' },
  { value: '5xx', label: '5xx خطأ خادم' },
];
const SOURCE_OPTIONS = [
  { value: '', label: 'كل المصادر' },
  { value: 'store', label: 'المتجر' },
  { value: 'admin', label: 'لوحة الإدارة' },
  { value: 'webhook', label: 'Webhook' },
];
const AUTH_OPTIONS = [
  { value: '', label: 'الهوية: الكل' },
  { value: 'yes', label: 'مسجّل دخول' },
  { value: 'no', label: 'مجهول' },
];
const LIMITED_OPTIONS = [
  { value: '', label: 'Rate limit: الكل' },
  { value: 'yes', label: 'المحدودة فقط' },
];

export default function RequestsTab({ params, setParam, setParamsBulk }) {
  const route = params.get('q') || '';
  const method = params.get('method') || '';
  const statusClass = params.get('statusClass') || '';
  const source = params.get('source') || '';
  const auth = params.get('auth') || '';
  const rateLimited = params.get('rateLimited') || '';
  const requestId = params.get('requestId') || '';
  const userFilter = params.get('userFilter') || '';
  const minMs = params.get('minMs') || '';
  const maxMs = params.get('maxMs') || '';
  const range = params.get('range') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const openReq = params.get('req') || '';

  const logs = useResource(
    () =>
      api
        .get('/admin/monitoring/requests', {
          params: cleanParams({
            route, method, statusClass, source, auth, rateLimited, requestId,
            user: userFilter, minMs, maxMs, range, from, to, page,
          }),
        })
        .then(({ data }) => data),
    [route, method, statusClass, source, auth, rateLimited, requestId, userFilter, minMs, maxMs, range, from, to, page]
  );

  const details = useResource(
    () =>
      openReq
        ? api.get(`/admin/monitoring/requests/${openReq}`).then(({ data }) => data)
        : Promise.resolve(null),
    [openReq]
  );

  const chips = [
    method && { key: 'method', label: method, onClear: () => setParam('method', '') },
    statusClass && { key: 'statusClass', label: statusClass, onClear: () => setParam('statusClass', '') },
    source && { key: 'source', label: SOURCE_OPTIONS.find((o) => o.value === source)?.label, onClear: () => setParam('source', '') },
    auth && { key: 'auth', label: AUTH_OPTIONS.find((o) => o.value === auth)?.label, onClear: () => setParam('auth', '') },
    rateLimited && { key: 'rateLimited', label: 'المحدودة فقط', onClear: () => setParam('rateLimited', '') },
    requestId && { key: 'requestId', label: `معرّف: ${requestId}`, onClear: () => setParam('requestId', '') },
    userFilter && { key: 'userFilter', label: `مستخدم: ${userFilter}`, onClear: () => setParam('userFilter', '') },
    minMs && { key: 'minMs', label: `≥ ${minMs}ms`, onClear: () => setParam('minMs', '') },
    maxMs && { key: 'maxMs', label: `≤ ${maxMs}ms`, onClear: () => setParam('maxMs', '') },
  ].filter(Boolean);

  const items = logs.data?.items || [];
  const request = details.data?.request;

  return (
    <div>
      <RangeButtons params={params} setParamsBulk={setParamsBulk} />

      <DataToolbar
        search={route}
        onSearchChange={(value) => setParam('q', value, { replace: true })}
        placeholder="بحث في المسار (مثال: /api/orders)"
        filters={[
          { key: 'method', label: 'الطريقة', value: method, options: METHOD_OPTIONS, onChange: (v) => setParam('method', v) },
          { key: 'statusClass', label: 'الرمز', value: statusClass, options: CLASS_OPTIONS, onChange: (v) => setParam('statusClass', v) },
          { key: 'source', label: 'المصدر', value: source, options: SOURCE_OPTIONS, onChange: (v) => setParam('source', v) },
          { key: 'auth', label: 'الهوية', value: auth, options: AUTH_OPTIONS, onChange: (v) => setParam('auth', v) },
          { key: 'rateLimited', label: 'Rate limit', value: rateLimited, options: LIMITED_OPTIONS, onChange: (v) => setParam('rateLimited', v) },
        ]}
        right={
          <div className="flex items-center gap-1.5">
            <input
              className="input-sm !w-32"
              dir="ltr"
              placeholder="Request ID"
              value={requestId}
              onChange={(e) => setParam('requestId', e.target.value)}
            />
            <input
              className="input-sm !w-24"
              dir="ltr"
              type="number"
              min="0"
              placeholder="≥ ms"
              aria-label="أقل زمن استجابة"
              value={minMs}
              onChange={(e) => setParam('minMs', e.target.value)}
            />
            <input
              className="input-sm !w-24"
              dir="ltr"
              type="number"
              min="0"
              placeholder="≤ ms"
              aria-label="أعلى زمن استجابة"
              value={maxMs}
              onChange={(e) => setParam('maxMs', e.target.value)}
            />
          </div>
        }
      />

      <FilterChips chips={chips} onClearAll={() => setParamsBulk(Object.fromEntries(chips.map((c) => [c.key, ''])))} />

      {logs.error && <p className="alert alert-error mb-4">{logs.error}</p>}
      {logs.data?.clamped && (
        <p className="alert alert-info mb-4 text-xs">النطاق الزمني طويل — تم قصّه إلى آخر 90 يوماً.</p>
      )}

      {logs.loading && !logs.data ? (
        <div className="h-64 animate-pulse rounded-xl bg-white/5" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ico name="emptySearch" />}
          title="لا توجد طلبات مطابقة"
          description="عدّل الفلاتر أو وسّع النطاق الزمني"
        />
      ) : (
        <div className="table-wrap">
          <table className="table-admin">
            <thead>
              <tr>
                <th>الوقت</th>
                <th>الطلب</th>
                <th>الرمز</th>
                <th>الزمن</th>
                <th>المستخدم</th>
                <th>IP</th>
                <th>الحجم</th>
                <th>المصدر</th>
              </tr>
            </thead>
            <tbody>
              {items.map((log) => (
                <tr
                  key={log._id}
                  className="cursor-pointer"
                  onClick={() => setParam('req', log.requestId)}
                >
                  <td className="whitespace-nowrap text-xs text-neutral-400">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td dir="ltr" className="max-w-[260px] truncate text-start">
                    <span className="me-1.5 text-xs font-bold text-neutral-500">{log.method}</span>
                    <span className="text-neutral-200">{log.route}</span>
                  </td>
                  <td>
                    <span className={statusBadgeClass(log.statusCode)} dir="ltr">
                      {log.statusCode}
                    </span>
                    {log.rateLimited && <span className="ms-1 badge badge-warn">محدود</span>}
                  </td>
                  <td dir="ltr" className="text-start">{formatDuration(log.durationMs)}</td>
                  <td className="max-w-[140px] truncate text-xs">
                    {log.user
                      ? log.user.globalName || log.user.username
                      : log.legacyAdmin
                        ? 'أدمن (لوحة قديمة)'
                        : '—'}
                  </td>
                  <td dir="ltr" className="text-start text-xs">{log.ip || '—'}</td>
                  <td dir="ltr" className="text-start text-xs">{formatBytes(log.responseSize)}</td>
                  <td className="text-xs">{SOURCE_OPTIONS.find((o) => o.value === log.source)?.label || log.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        page={logs.data?.page || 1}
        pages={logs.data?.pages || 1}
        total={logs.data?.total}
        onPage={(next) => setParam('page', String(next))}
      />

      {/* Request details drawer */}
      <Drawer
        open={!!openReq}
        onClose={() => setParam('req', '')}
        title="تفاصيل الطلب"
        subtitle={openReq}
        size="2xl"
      >
        {details.loading && <div className="h-40 animate-pulse rounded-xl bg-white/5" />}
        {details.error && <p className="alert alert-error">{details.error}</p>}
        {request && (
          <>
            <div className="panel mb-4 space-y-2 text-sm">
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">الوقت</span>
                <span>{formatDateTime(request.timestamp)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">الطلب</span>
                <span dir="ltr" className="min-w-0 truncate">{request.method} {request.path}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">المسار المعياري</span>
                <span dir="ltr">{request.route}</span>
              </p>
              <p className="flex items-center justify-between gap-3">
                <span className="text-neutral-500">الرمز / الزمن</span>
                <span>
                  <span className={statusBadgeClass(request.statusCode)} dir="ltr">{request.statusCode}</span>
                  <span className="ms-2" dir="ltr">{formatDuration(request.durationMs)}</span>
                </span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">المستخدم</span>
                <span dir="ltr">
                  {request.user ? `${request.user.globalName || request.user.username} · ${request.user.email || ''}` : 'مجهول'}
                </span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">IP / المتصفح</span>
                <span dir="ltr" className="min-w-0 truncate text-xs">{request.ip || '—'} · {request.userAgent || '—'}</span>
              </p>
              {request.referrer && (
                <p className="flex justify-between gap-3">
                  <span className="text-neutral-500">المُحيل</span>
                  <span dir="ltr" className="min-w-0 truncate text-xs">{request.referrer}</span>
                </p>
              )}
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">حجم الاستجابة</span>
                <span dir="ltr">{formatBytes(request.responseSize)}</span>
              </p>
              {request.errorName && (
                <p className="flex justify-between gap-3">
                  <span className="text-neutral-500">الخطأ</span>
                  <span dir="ltr" className="min-w-0 text-red-300">{request.errorName}: {request.errorMessage}</span>
                </p>
              )}
            </div>

            {request.queryPreview && (
              <>
                <h4 className="mb-1 text-xs font-bold text-neutral-400">معاملات الاستعلام (منقّحة)</h4>
                <pre className="panel mb-3 overflow-x-auto whitespace-pre-wrap break-all text-xs text-neutral-300" dir="ltr">
                  {request.queryPreview}
                </pre>
              </>
            )}
            {request.bodyPreview && (
              <>
                <h4 className="mb-1 text-xs font-bold text-neutral-400">جسم الطلب (منقّح ومقتطع)</h4>
                <pre className="panel mb-3 overflow-x-auto whitespace-pre-wrap break-all text-xs text-neutral-300" dir="ltr">
                  {request.bodyPreview}
                </pre>
              </>
            )}

            {(details.data?.securityEvents || []).length > 0 && (
              <>
                <h4 className="mb-2 text-sm font-bold text-neutral-300">أحداث أمنية مرتبطة</h4>
                <ul className="space-y-2">
                  {details.data.securityEvents.map((event) => {
                    const meta = severityMeta(event.severity);
                    return (
                      <li key={event._id} className="panel !p-3 text-sm">
                        <span className={badgeClass(meta.tone)}>{meta.label}</span>
                        <span className="ms-2 font-bold">{eventTypeLabel(event.type)}</span>
                        <p className="mt-1 text-xs text-neutral-400">{event.description}</p>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </Drawer>
    </div>
  );
}
