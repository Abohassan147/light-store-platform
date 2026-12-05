import { Fragment, useState } from 'react';
import api from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import DataToolbar from '../../../components/admin/DataToolbar';
import Pagination from '../../../components/admin/Pagination';
import EmptyState from '../../../components/EmptyState';
import Ico from '../../../components/admin/Ico';
import { cleanParams, formatDateTime } from '../../../lib/monitoring';
import RangeButtons from './RangeButtons';

/* Immutable admin audit trail (super admin only — enforced server-side).
   Read-only by design: there is no edit or delete anywhere, on purpose.
   Clicking a row expands its Before/After diff in place. */

export default function AuditTab({ params, setParam, setParamsBulk }) {
  const actor = params.get('actor') || '';
  const action = params.get('q') || '';
  const range = params.get('range') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [expanded, setExpanded] = useState('');

  const logs = useResource(
    () =>
      api
        .get('/admin/monitoring/audit-logs', {
          params: cleanParams({ actor, action, range, from, to, page }),
        })
        .then(({ data }) => data),
    [actor, action, range, from, to, page]
  );

  const items = logs.data?.items || [];

  return (
    <div>
      <RangeButtons params={params} setParamsBulk={setParamsBulk} defaultRange="30d" />

      <DataToolbar
        search={action}
        onSearchChange={(value) => setParam('q', value, { replace: true })}
        placeholder="بحث في نوع الإجراء…"
        right={
          <input
            className="input-sm !w-40"
            placeholder="اسم المنفّذ"
            value={actor}
            onChange={(e) => setParam('actor', e.target.value)}
          />
        }
      />

      {logs.error && <p className="alert alert-error mb-4">{logs.error}</p>}

      {logs.loading && !logs.data ? (
        <div className="h-64 animate-pulse rounded-xl bg-white/5" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ico name="emptySearch" />}
          title="لا توجد سجلات مطابقة"
          description="سجل التدقيق يبدأ من لحظة تفعيل مركز المراقبة"
        />
      ) : (
        <div className="table-wrap">
          <table className="table-admin">
            <thead>
              <tr>
                <th>الوقت</th>
                <th>المنفّذ</th>
                <th>الإجراء</th>
                <th>الهدف</th>
                <th>السبب</th>
                <th>التغييرات</th>
              </tr>
            </thead>
            <tbody>
              {items.map((log) => (
                // Fragment (not <>) because a two-row group needs one key
                <Fragment key={log._id}>
                  <tr
                    className={log.changes?.length ? 'cursor-pointer' : ''}
                    onClick={() =>
                      log.changes?.length && setExpanded(expanded === log._id ? '' : log._id)
                    }
                  >
                    <td className="whitespace-nowrap text-xs text-neutral-400">
                      {formatDateTime(log.timestamp)}
                    </td>
                    <td className="max-w-[140px] truncate font-bold">{log.actorName}</td>
                    <td className="max-w-[200px] truncate text-xs">{log.action}</td>
                    <td className="max-w-[160px] truncate text-xs text-neutral-400">
                      {log.targetType}
                      {log.targetLabel && ` · ${log.targetLabel}`}
                    </td>
                    <td className="max-w-[200px] truncate text-xs text-neutral-400">
                      {log.reason || log.note || '—'}
                    </td>
                    <td dir="ltr" className="text-start text-xs">
                      {log.changes?.length || 0}
                    </td>
                  </tr>
                  {expanded === log._id && (
                    <tr>
                      <td colSpan={6}>
                        <div className="panel my-1 space-y-1 text-xs">
                          {log.changes.map((change) => (
                            <p key={change.field} className="flex flex-wrap items-center gap-2">
                              <b className="text-neutral-300" dir="ltr">{change.field}</b>
                              <span className="text-red-300/80" dir="ltr">{change.before || '—'}</span>
                              <span className="text-neutral-600">←</span>
                              <span className="text-emerald-300/80" dir="ltr">{change.after || '—'}</span>
                            </p>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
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
    </div>
  );
}
