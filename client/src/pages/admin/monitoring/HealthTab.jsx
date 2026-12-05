import api from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import StatCard from '../../../components/admin/StatCard';
import { count } from '../dashboard/format';
import { formatBytes, formatDateTime, formatDuration, formatUptime } from '../../../lib/monitoring';

/* System health. Two depths on purpose (enforced server-side):
   - every admin sees the traffic-light basics (API/DB/bot up, uptime);
   - the super tier also gets process internals, traffic rates, disk/memory
     and log-collection status — numbers only, never paths or env values. */

function StatusPill({ ok, okLabel, badLabel }) {
  return (
    <span className={ok ? 'badge badge-ok' : 'badge badge-danger'}>{ok ? okLabel : badLabel}</span>
  );
}

function PanelRow({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/5 py-2 text-sm last:border-b-0">
      <span className="text-neutral-500">{label}</span>
      <span className="min-w-0 text-end text-neutral-200">{children}</span>
    </div>
  );
}

export default function HealthTab({ superAdmin }) {
  const health = useResource(
    () => api.get('/admin/monitoring/system-health').then(({ data }) => data),
    []
  );

  const d = health.data;
  const loading = health.loading && !d;

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button type="button" className="btn-quiet" onClick={() => health.reload()} disabled={health.loading}>
          {health.loading ? '…تحديث' : 'تحديث'}
        </button>
      </div>

      {health.error && <p className="alert alert-error mb-4">{health.error}</p>}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={loading} label="خادم API" value={d ? 'يعمل' : '—'} tone="ok" />
        <StatCard
          loading={loading}
          label="قاعدة البيانات MongoDB"
          value={d ? (d.dbConnected ? 'متصلة' : 'غير متصلة') : '—'}
          tone={d?.dbConnected ? 'ok' : 'danger'}
        />
        <StatCard
          loading={loading}
          label="بوت Discord"
          value={d ? (d.botReady ? 'متصل' : 'غير متصل') : '—'}
          tone={d?.botReady ? 'ok' : 'warn'}
          hint={d && !d.botReady ? 'التذاكر والفحص الحي للرتب متوقفان' : ''}
        />
        <StatCard loading={loading} label="مدة التشغيل" value={d ? formatUptime(d.uptimeSec) : '—'} />
      </div>

      {d && !superAdmin && (
        <p className="alert alert-info text-xs">
          التفاصيل التقنية الكاملة (الذاكرة، المعالج، معدلات الحركة، حالة السجلات) متاحة للمشرف
          الأعلى فقط.
        </p>
      )}

      {d && superAdmin && (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="طلبات / دقيقة (آخر 5 د)" value={String(d.traffic?.requestsPerMinute ?? '—')} tone="gold" />
            <StatCard label="متوسط الاستجابة (15 د)" value={formatDuration(d.traffic?.avgDurationMs15m)} />
            <StatCard
              label="نسبة أخطاء الخادم (15 د)"
              value={`${d.traffic?.errorRate15m ?? 0}%`}
              tone={(d.traffic?.errorRate15m || 0) > 1 ? 'danger' : 'ok'}
            />
            <StatCard
              label="وضع الصيانة"
              value={d.maintenanceMode ? 'مفعّل' : 'متوقف'}
              tone={d.maintenanceMode ? 'warn' : 'ok'}
              to="/admin/settings"
              hint="يُدار من إعدادات الموقع"
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <div className="card !p-4">
              <h3 className="mb-2 text-sm font-bold text-neutral-300">العملية (Node)</h3>
              <PanelRow label="إصدار Node">
                <span dir="ltr">{d.node}</span>
              </PanelRow>
              <PanelRow label="PM2">
                <span dir="ltr">
                  {d.pm2?.pmId !== '' ? `pm_id: ${d.pm2.pmId}` : '—'}
                  {d.pm2?.instance !== '' ? ` · instance: ${d.pm2.instance}` : ''}
                </span>
              </PanelRow>
              <PanelRow label="الذاكرة (RSS)">
                <span dir="ltr">{formatBytes(d.memory?.rssBytes)}</span>
              </PanelRow>
              <PanelRow label="Heap">
                <span dir="ltr">
                  {formatBytes(d.memory?.heapUsedBytes)} / {formatBytes(d.memory?.heapTotalBytes)}
                </span>
              </PanelRow>
              <PanelRow label="المعالج">
                <span dir="ltr">
                  {d.cpu?.cores} أنوية · load: {(d.cpu?.loadAvg || []).join(' / ') || '—'}
                </span>
              </PanelRow>
              <PanelRow label="القرص">
                {d.disk ? (
                  <span dir="ltr">
                    متاح {formatBytes(d.disk.freeBytes)} من {formatBytes(d.disk.totalBytes)}
                  </span>
                ) : (
                  'غير متاح على هذه المنصة'
                )}
              </PanelRow>
            </div>

            <div className="card !p-4">
              <h3 className="mb-2 text-sm font-bold text-neutral-300">التكاملات والسجلات</h3>
              <PanelRow label="Stripe">
                <StatusPill ok={d.stripeEnabled} okLabel="مفعّل" badLabel="معطّل" />
              </PanelRow>
              <PanelRow label="آخر Webhook ناجح">
                {d.stripe?.lastWebhookAt ? (
                  <span className="text-xs">
                    {formatDateTime(d.stripe.lastWebhookAt)}
                    <span className="ms-1 text-neutral-500" dir="ltr">
                      ({d.stripe.lastWebhookType} · {d.stripe.lastWebhookOrder})
                    </span>
                  </span>
                ) : (
                  '—'
                )}
              </PanelRow>
              <PanelRow label="تسجيل طلبات API">
                <StatusPill ok={d.loggingEnabled} okLabel="يعمل" badLabel="معطّل" />
              </PanelRow>
              {['apiRequests', 'securityEvents', 'auditLogs', 'sessions'].map((key) => {
                const labels = {
                  apiRequests: 'سجل طلبات API',
                  securityEvents: 'الأحداث الأمنية',
                  auditLogs: 'سجل التدقيق',
                  sessions: 'الجلسات',
                };
                const entry = d.logs?.[key];
                return (
                  <PanelRow key={key} label={labels[key]}>
                    <span className="text-xs">
                      <span dir="ltr">{count(entry?.count)}</span> سجل
                      {entry?.newestAt && (
                        <span className="ms-1 text-neutral-500">— آخرها {formatDateTime(entry.newestAt)}</span>
                      )}
                    </span>
                  </PanelRow>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
