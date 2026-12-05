import { useState } from 'react';
import api, { apiErrorMessage } from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import DataToolbar from '../../../components/admin/DataToolbar';
import Pagination from '../../../components/admin/Pagination';
import EmptyState from '../../../components/EmptyState';
import Ico from '../../../components/admin/Ico';
import { useToast } from '../../../components/ToastProvider';
import { badgeClass, cleanParams, formatDateTime, sessionStatusMeta } from '../../../lib/monitoring';
import ReasonDialog from './ReasonDialog';

/* Active and recently-expired sessions across the whole store. Only the safe
   short fingerprint is ever shown — the server never exposes token material.
   Revocation is super-admin-only and takes effect within ~60s (the session
   guard cache TTL, see server lib/sessionGuard.js). */

const STATUS_OPTIONS = [
  { value: '', label: 'كل الجلسات' },
  { value: 'active', label: 'النشطة' },
  { value: 'expired', label: 'المنتهية' },
  { value: 'revoked', label: 'المُنهاة' },
];
const TYPE_OPTIONS = [
  { value: '', label: 'كل الأنواع' },
  { value: 'user', label: 'عملاء' },
  { value: 'admin', label: 'أدمن (بريد/كلمة مرور)' },
];

export default function SessionsTab({ params, setParam, superAdmin }) {
  const toast = useToast();
  const status = params.get('status') || '';
  const userType = params.get('userType') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const sessions = useResource(
    () =>
      api
        .get('/admin/monitoring/sessions', { params: cleanParams({ status, userType, page }) })
        .then(({ data }) => data),
    [status, userType, page]
  );

  const revoke = async (reason) => {
    if (!target) return;
    setBusy(true);
    try {
      await api.delete(`/admin/monitoring/sessions/${target._id}`, { data: { reason } });
      toast.success('تم إنهاء الجلسة');
      setTarget(null);
      sessions.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر إنهاء الجلسة'));
    } finally {
      setBusy(false);
    }
  };

  const items = sessions.data?.items || [];

  return (
    <div>
      <DataToolbar
        filters={[
          { key: 'status', label: 'الحالة', value: status, options: STATUS_OPTIONS, onChange: (v) => setParam('status', v) },
          { key: 'userType', label: 'النوع', value: userType, options: TYPE_OPTIONS, onChange: (v) => setParam('userType', v) },
        ]}
      />

      {sessions.error && <p className="alert alert-error mb-4">{sessions.error}</p>}

      {sessions.loading && !sessions.data ? (
        <div className="h-64 animate-pulse rounded-xl bg-white/5" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ico name="emptySearch" />}
          title="لا توجد جلسات مطابقة"
          description="الجلسات تُسجل عند تسجيل الدخول — القديمة تُحذف تلقائياً بعد انتهائها"
        />
      ) : (
        <div className="table-wrap">
          <table className="table-admin">
            <thead>
              <tr>
                <th>المستخدم</th>
                <th>البصمة</th>
                <th>المزوّد</th>
                <th>الدخول</th>
                <th>آخر نشاط</th>
                <th>IP</th>
                <th>الجهاز</th>
                <th>تنتهي</th>
                <th>الحالة</th>
                {superAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {items.map((session) => {
                const meta = sessionStatusMeta(session.status);
                return (
                  <tr key={session._id}>
                    <td className="max-w-[160px]">
                      <p className="truncate font-bold text-white">
                        {session.user
                          ? session.user.globalName || session.user.username || '—'
                          : session.userType === 'admin'
                            ? 'أدمن (لوحة قديمة)'
                            : '—'}
                      </p>
                      {session.user?.email && (
                        <p className="truncate text-xs text-neutral-500" dir="ltr">{session.user.email}</p>
                      )}
                    </td>
                    <td dir="ltr" className="text-start font-mono text-xs">{session.fingerprint}</td>
                    <td dir="ltr" className="text-start text-xs">{session.provider || '—'}</td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">{formatDateTime(session.createdAt)}</td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">{formatDateTime(session.lastSeenAt)}</td>
                    <td dir="ltr" className="text-start text-xs">{session.ip || '—'}</td>
                    <td dir="ltr" className="max-w-[160px] truncate text-start text-xs text-neutral-500">
                      {session.userAgent || '—'}
                    </td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">{formatDateTime(session.expiresAt)}</td>
                    <td><span className={badgeClass(meta.tone)}>{meta.label}</span></td>
                    {superAdmin && (
                      <td>
                        {session.status === 'active' && (
                          <button
                            type="button"
                            className="btn-danger !px-2 !py-1 text-xs"
                            onClick={() => setTarget(session)}
                          >
                            إنهاء
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        page={sessions.data?.page || 1}
        pages={sessions.data?.pages || 1}
        total={sessions.data?.total}
        onPage={(next) => setParam('page', String(next))}
      />

      <ReasonDialog
        open={!!target}
        title={`إنهاء الجلسة ${target?.fingerprint || ''}`}
        body="سيُسجل خروج هذا الجهاز خلال دقيقة على الأكثر، وسيُدوَّن الإجراء في سجل التدقيق."
        confirmLabel="إنهاء الجلسة"
        busy={busy}
        onConfirm={revoke}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
