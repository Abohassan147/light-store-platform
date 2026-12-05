import api from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import StatCard from '../../../components/admin/StatCard';
import LineChart from '../../../components/admin/charts/LineChart';
import DonutChart from '../../../components/admin/charts/DonutChart';
import { count } from '../dashboard/format';
import { bucketShortLabel, cleanParams, formatDuration } from '../../../lib/monitoring';
import RangeButtons from './RangeButtons';

/* Overview: summary KPI tiles + traffic charts, all aggregated server-side
   (GET /admin/monitoring/overview) and briefly cached there. Regions render
   independently — a slow aggregation must never blank the whole tab (the
   Dashboard learned this the hard way). */

function ChartCard({ title, children }) {
  return (
    <div className="card !p-4">
      <h3 className="mb-3 text-sm font-bold text-neutral-300">{title}</h3>
      {children}
    </div>
  );
}

export default function OverviewTab({ params, setParamsBulk }) {
  const range = params.get('range') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';

  const overview = useResource(
    () =>
      api
        .get('/admin/monitoring/overview', { params: cleanParams({ range, from, to }) })
        .then(({ data }) => data),
    [range, from, to]
  );

  const d = overview.data;
  const loading = overview.loading && !d;

  return (
    <div>
      <RangeButtons params={params} setParamsBulk={setParamsBulk} />

      {overview.error && <p className="alert alert-error mb-4">{overview.error}</p>}
      {d?.sampled && (
        <p className="alert alert-info mb-4 text-xs">
          تسجيل الطلبات الناجحة يعمل بالعيّنة (sampling) — الأرقام أدناه تقريبية للحركة الناجحة
          ودقيقة تماماً للأخطاء.
        </p>
      )}

      {/* Users + sessions */}
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={loading} label="إجمالي المستخدمين" value={count(d?.users.total)} tone="gold" />
        <StatCard loading={loading} label="نشطون خلال 24 ساعة" value={count(d?.users.active24h)} tone="ok" />
        <StatCard loading={loading} label="مستخدمون جدد اليوم" value={count(d?.users.newToday)} />
        <StatCard
          loading={loading}
          label="موقوفون / محظورون"
          value={`${count(d?.users.suspended)} / ${count(d?.users.blocked)}`}
          tone={(d?.users.suspended || 0) + (d?.users.blocked || 0) > 0 ? 'warn' : 'plain'}
        />
      </div>

      {/* API traffic in the selected window */}
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={loading} label="طلبات API في الفترة" value={count(d?.api.total)} tone="gold" />
        <StatCard loading={loading} label="طلبات ناجحة" value={count(d?.api.ok)} tone="ok" />
        <StatCard
          loading={loading}
          label="طلبات فاشلة (4xx / 5xx)"
          value={`${count(d?.api.c4)} / ${count(d?.api.c5)}`}
          tone={(d?.api.c5 || 0) > 0 ? 'danger' : (d?.api.c4 || 0) > 0 ? 'warn' : 'plain'}
        />
        <StatCard
          loading={loading}
          label="متوسط زمن الاستجابة"
          value={formatDuration(d?.api.avgDurationMs)}
        />
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={loading} label="جلسات نشطة حالياً" value={count(d?.sessions.active)} />
        <StatCard
          loading={loading}
          label="محاولات دخول فاشلة"
          value={count(d?.security.failedLogins)}
          tone={(d?.security.failedLogins || 0) > 0 ? 'warn' : 'plain'}
        />
        <StatCard
          loading={loading}
          label="طلبات محدودة (rate limit)"
          value={count(d?.api.rateLimited)}
          tone={(d?.api.rateLimited || 0) > 0 ? 'warn' : 'plain'}
        />
        <StatCard
          loading={loading}
          label="أحداث أمنية بانتظار المراجعة"
          value={count(d?.security.suspiciousOpen)}
          tone={(d?.security.suspiciousOpen || 0) > 0 ? 'danger' : 'ok'}
          hint={(d?.security.suspiciousOpen || 0) > 0 ? 'افتح تبويب «أحداث الأمان»' : ''}
        />
      </div>

      {/* Charts */}
      {loading ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="h-56 animate-pulse rounded-xl bg-white/5" />
          <div className="h-56 animate-pulse rounded-xl bg-white/5" />
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <ChartCard title="طلبات API عبر الوقت">
            <LineChart
              series={(d?.charts.requests || []).map((b) => ({ key: b.bucket, value: b.total }))}
              valueKey="value"
              label="الطلبات"
              formatKey={bucketShortLabel}
              formatValue={count}
            />
          </ChartCard>

          <ChartCard title="الطلبات الفاشلة عبر الوقت">
            <LineChart
              series={(d?.charts.requests || []).map((b) => ({ key: b.bucket, value: b.failed }))}
              valueKey="value"
              label="الفاشلة"
              formatKey={bucketShortLabel}
              formatValue={count}
            />
          </ChartCard>

          <ChartCard title="زمن الاستجابة (متوسط)">
            <LineChart
              series={(d?.charts.requests || []).map((b) => ({
                key: b.bucket,
                value: b.avgDuration,
              }))}
              valueKey="value"
              label="متوسط (ms)"
              formatKey={bucketShortLabel}
              formatValue={(v) => formatDuration(v)}
            />
          </ChartCard>

          <ChartCard title="مستخدمون جدد عبر الوقت">
            <LineChart
              series={(d?.charts.newUsers || []).map((b) => ({ key: b.bucket, value: b.count }))}
              valueKey="value"
              label="مستخدمون جدد"
              formatKey={bucketShortLabel}
              formatValue={count}
            />
          </ChartCard>

          <ChartCard title="توزيع رموز الاستجابة (HTTP)">
            <DonutChart
              items={(d?.charts.statusDist || []).map((s) => ({
                label: `${String(s.classLabel)[0]}xx`,
                value: s.count,
              }))}
              formatValue={count}
            />
          </ChartCard>

          <ChartCard title="أكثر المسارات طلباً">
            {(d?.charts.topRoutes || []).length === 0 ? (
              <p className="flex h-40 items-center justify-center text-sm text-neutral-600">
                لا توجد بيانات في هذه الفترة
              </p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {(d?.charts.topRoutes || []).map((r) => (
                  <li key={`${r.method} ${r.route}`} className="flex items-center gap-2">
                    <span className="badge badge-muted shrink-0" dir="ltr">
                      {r.method}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-neutral-300" dir="ltr">
                      {r.route}
                    </span>
                    <b className="shrink-0 text-neutral-200" dir="ltr">
                      {count(r.count)}
                    </b>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
}
