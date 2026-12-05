import { useState } from 'react';
import { Link } from 'react-router-dom';
import api, { apiErrorMessage } from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import Drawer from '../../../components/admin/Drawer';
import Tabs from '../../../components/admin/Tabs';
import { useToast } from '../../../components/ToastProvider';
import { StatusBadge, PaymentBadge } from '../../../utils/orderStatus';
import {
  badgeClass,
  formatDateTime,
  formatDuration,
  sessionStatusMeta,
  statusBadgeClass,
  userStatusMeta,
} from '../../../lib/monitoring';
import { count, money } from '../dashboard/format';
import ReasonDialog from './ReasonDialog';

/* Full user profile drawer: identity, commerce, activity, sessions — plus the
   moderation actions for super admins. Every sensitive action goes through
   ReasonDialog (mandatory reason → immutable audit log, enforced server-side).

   The activity/sessions tabs fetch lazily when opened: fifty request-log rows
   are useless weight while the admin only wanted the email. */

function InfoRow({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-white/5 py-2 text-sm">
      <span className="shrink-0 text-neutral-500">{label}</span>
      <span className="min-w-0 text-end text-neutral-200">{children}</span>
    </div>
  );
}

export default function UserDrawer({ userId, superAdmin, onClose, onChanged }) {
  const toast = useToast();
  const open = !!userId;
  const [tab, setTab] = useState('info');
  const [action, setAction] = useState(null); // { kind, label, payload }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const detail = useResource(
    () =>
      userId
        ? api.get(`/admin/monitoring/users/${userId}`).then(({ data }) => data)
        : Promise.resolve(null),
    [userId]
  );
  const activity = useResource(
    () =>
      userId && tab === 'activity'
        ? api.get(`/admin/monitoring/users/${userId}/activity`).then(({ data }) => data)
        : Promise.resolve(null),
    [userId, tab]
  );
  const sessions = useResource(
    () =>
      userId && tab === 'sessions'
        ? api.get(`/admin/monitoring/users/${userId}/sessions`).then(({ data }) => data)
        : Promise.resolve(null),
    [userId, tab]
  );

  const user = detail.data?.user;
  const commerce = detail.data?.commerce;

  const runAction = async (reason) => {
    if (!action) return;
    setBusy(true);
    try {
      if (action.kind === 'status') {
        await api.patch(`/admin/monitoring/users/${userId}/status`, {
          status: action.payload,
          reason,
        });
      } else if (action.kind === 'role') {
        await api.patch(`/admin/monitoring/users/${userId}/role`, {
          role: action.payload,
          reason,
        });
      } else if (action.kind === 'revoke-all') {
        await api.post(`/admin/monitoring/users/${userId}/revoke-sessions`, { reason });
      } else if (action.kind === 'revoke-session') {
        await api.delete(`/admin/monitoring/sessions/${action.payload}`, { data: { reason } });
      }
      toast.success('تم تنفيذ الإجراء وتسجيله في سجل التدقيق');
      setAction(null);
      detail.reload();
      sessions.reload();
      onChanged?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر تنفيذ الإجراء'));
    } finally {
      setBusy(false);
    }
  };

  const addNote = async (e) => {
    e.preventDefault();
    if (note.trim().length < 2) return;
    setBusy(true);
    try {
      await api.post(`/admin/monitoring/users/${userId}/note`, { note: note.trim() });
      toast.success('تمت إضافة الملاحظة');
      setNote('');
      detail.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر إضافة الملاحظة'));
    } finally {
      setBusy(false);
    }
  };

  const statusMeta = userStatusMeta(user?.status);

  return (
    <Drawer
      open={open}
      onClose={() => {
        setTab('info');
        onClose?.();
      }}
      title={user ? user.globalName || user.username || 'مستخدم' : '…'}
      subtitle={user ? `معرّف: ${user._id}` : ''}
      size="3xl"
    >
      {detail.error && <p className="alert alert-error mb-4">{detail.error}</p>}
      {detail.loading && !detail.data && <div className="h-40 animate-pulse rounded-xl bg-white/5" />}

      {user && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className={badgeClass(statusMeta.tone)}>{statusMeta.label}</span>
            <span className={user.role === 'admin' ? 'badge badge-gold' : 'badge badge-muted'}>
              {user.role === 'admin' ? 'أدمن (قاعدة البيانات)' : 'عميل'}
            </span>
            {user.isAdminUser && <span className="badge badge-gold">صلاحيات إدارية فعلية</span>}
            {user.emailVerified ? (
              <span className="badge badge-ok">بريد موثّق</span>
            ) : (
              <span className="badge badge-muted">بريد غير موثّق</span>
            )}
          </div>

          {user.status !== 'active' && user.statusReason && (
            <p className="alert alert-warn mb-4 text-xs">
              سبب {user.status === 'blocked' ? 'الحظر' : 'الإيقاف'}: {user.statusReason}
              {user.statusChangedAt && ` — ${formatDateTime(user.statusChangedAt)}`}
            </p>
          )}

          <Tabs
            tabs={[
              { key: 'info', label: 'المعلومات' },
              { key: 'activity', label: 'النشاط' },
              { key: 'sessions', label: 'الجلسات', badge: detail.data?.activity?.activeSessions || 0 },
            ]}
            value={tab}
            onChange={setTab}
            className="mb-4"
          />

          <Tabs.Panel when="info" value={tab}>
            <div className="panel mb-4">
              <InfoRow label="البريد الإلكتروني">
                <span dir="ltr">{user.email || '—'}</span>
              </InfoRow>
              <InfoRow label="Discord">
                <span dir="ltr">
                  {user.discordId ? `@${user.username} · ${user.discordId}` : '—'}
                </span>
              </InfoRow>
              <InfoRow label="Google">{user.hasGoogle ? 'مرتبط' : '—'}</InfoRow>
              <InfoRow label="اللغة / العملة">
                <span dir="ltr">
                  {user.locale || 'ar'}
                  {user.preferredCurrency ? ` · ${user.preferredCurrency.toUpperCase()}` : ''}
                </span>
              </InfoRow>
              <InfoRow label="تاريخ التسجيل">{formatDateTime(user.createdAt)}</InfoRow>
              <InfoRow label="آخر تحديث">{formatDateTime(user.updatedAt)}</InfoRow>
              <InfoRow label="آخر تسجيل دخول">{formatDateTime(user.lastLoginAt)}</InfoRow>
              <InfoRow label="أحداث أمنية مسجلة">
                <span dir="ltr">{count(detail.data?.activity?.securityEvents)}</span>
              </InfoRow>
            </div>

            <h4 className="mb-2 text-sm font-bold text-neutral-300">المشتريات</h4>
            <div className="mb-3 grid grid-cols-3 gap-2 text-center text-sm">
              <div className="panel !p-3">
                <p className="text-lg font-black text-gold" dir="ltr">{count(commerce?.ordersCount)}</p>
                <p className="text-xs text-neutral-500">طلبات</p>
              </div>
              <div className="panel !p-3">
                <p className="text-lg font-black text-gold" dir="ltr">{money(commerce?.totalSpent || 0, 'usd')}</p>
                <p className="text-xs text-neutral-500">إجمالي الإنفاق</p>
              </div>
              <div className="panel !p-3">
                <p className="truncate text-lg font-black text-neutral-200" dir="ltr">
                  {(commerce?.coupons || []).length ? commerce.coupons.join('، ') : '—'}
                </p>
                <p className="text-xs text-neutral-500">كوبونات مستخدمة</p>
              </div>
            </div>

            {(commerce?.orders || []).length > 0 && (
              <div className="table-wrap mb-4">
                <table className="table-admin">
                  <thead>
                    <tr>
                      <th>الطلب</th>
                      <th>الحالة</th>
                      <th>الدفع</th>
                      <th>المبلغ</th>
                      <th>التاريخ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {commerce.orders.map((order) => (
                      <tr key={order._id}>
                        <td>
                          <Link
                            to={`/admin/orders/${order._id}`}
                            className="font-bold text-gold hover:underline"
                            dir="ltr"
                          >
                            {order.orderNumber}
                          </Link>
                        </td>
                        <td><StatusBadge status={order.status} /></td>
                        <td><PaymentBadge paymentStatus={order.paymentStatus} /></td>
                        <td dir="ltr" className="text-start">
                          {order.amount != null ? money(order.amount, order.currency || 'usd') : '—'}
                        </td>
                        <td className="whitespace-nowrap text-xs text-neutral-400">
                          {formatDateTime(order.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(detail.data?.notes || []).length > 0 && (
              <>
                <h4 className="mb-2 text-sm font-bold text-neutral-300">ملاحظات إدارية</h4>
                <ul className="mb-4 space-y-2">
                  {detail.data.notes.map((n) => (
                    <li key={n._id} className="panel !p-3 text-sm">
                      <p className="text-neutral-200">{n.note}</p>
                      <p className="mt-1 text-xs text-neutral-500">
                        {n.actorName} — {formatDateTime(n.timestamp)}
                      </p>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <form onSubmit={addNote} className="mb-6 flex items-start gap-2">
              <input
                className="input-sm flex-1"
                placeholder="أضف ملاحظة إدارية داخلية…"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
              />
              <button type="submit" className="btn-quiet shrink-0" disabled={busy || note.trim().length < 2}>
                إضافة
              </button>
            </form>

            {superAdmin && (
              <div className="rounded-xl border border-red-500/20 bg-red-500/[0.03] p-4">
                <h4 className="mb-3 text-sm font-bold text-red-300">إجراءات حساسة (تُسجل في سجل التدقيق)</h4>
                <div className="flex flex-wrap gap-2">
                  {user.status !== 'suspended' && user.status !== 'blocked' && (
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => setAction({ kind: 'status', payload: 'suspended', label: 'إيقاف الحساب مؤقتاً' })}
                    >
                      إيقاف مؤقت
                    </button>
                  )}
                  {user.status !== 'blocked' && (
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => setAction({ kind: 'status', payload: 'blocked', label: 'حظر الحساب نهائياً' })}
                    >
                      حظر
                    </button>
                  )}
                  {user.status !== 'active' && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => setAction({ kind: 'status', payload: 'active', label: 'إعادة تفعيل الحساب' })}
                    >
                      إعادة تفعيل
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setAction({ kind: 'revoke-all', label: 'إنهاء جميع الجلسات' })}
                  >
                    إنهاء جميع الجلسات
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() =>
                      setAction({
                        kind: 'role',
                        payload: user.role === 'admin' ? 'customer' : 'admin',
                        label:
                          user.role === 'admin'
                            ? 'تخفيض الرتبة إلى عميل'
                            : 'ترقية الرتبة إلى أدمن (قاعدة البيانات)',
                      })
                    }
                  >
                    {user.role === 'admin' ? 'تخفيض إلى عميل' : 'ترقية إلى أدمن'}
                  </button>
                </div>
                <p className="field-hint mt-2">
                  لا يمكن تعديل حساب يملك صلاحيات إدارية فعلية — أزل رتبة Discord أولاً.
                </p>
              </div>
            )}
          </Tabs.Panel>

          <Tabs.Panel when="activity" value={tab}>
            {activity.loading && <div className="h-40 animate-pulse rounded-xl bg-white/5" />}
            {activity.error && <p className="alert alert-error">{activity.error}</p>}
            {activity.data && (
              <>
                <h4 className="mb-2 text-sm font-bold text-neutral-300">عناوين IP وأجهزة حديثة</h4>
                <div className="panel mb-4 text-xs">
                  <p className="mb-1 text-neutral-400" dir="ltr">
                    {(activity.data.ips || []).join(' · ') || '—'}
                  </p>
                  {(activity.data.userAgents || []).slice(0, 3).map((agent) => (
                    <p key={agent} className="truncate text-neutral-600" dir="ltr">{agent}</p>
                  ))}
                </div>

                <h4 className="mb-2 text-sm font-bold text-neutral-300">سجل الدخول</h4>
                {(activity.data.logins || []).length === 0 ? (
                  <p className="mb-4 text-sm text-neutral-600">لا توجد جلسات مسجلة بعد</p>
                ) : (
                  <div className="table-wrap mb-4">
                    <table className="table-admin">
                      <thead>
                        <tr>
                          <th>الدخول</th>
                          <th>المزوّد</th>
                          <th>IP</th>
                          <th>الحالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activity.data.logins.map((session) => {
                          const meta = sessionStatusMeta(session.status);
                          return (
                            <tr key={session._id}>
                              <td className="whitespace-nowrap text-xs">{formatDateTime(session.createdAt)}</td>
                              <td dir="ltr" className="text-start text-xs">{session.provider || '—'}</td>
                              <td dir="ltr" className="text-start text-xs">{session.ip || '—'}</td>
                              <td><span className={badgeClass(meta.tone)}>{meta.label}</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <h4 className="mb-2 text-sm font-bold text-neutral-300">آخر طلبات API</h4>
                {(activity.data.requests || []).length === 0 ? (
                  <p className="text-sm text-neutral-600">لا توجد طلبات مسجلة</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table-admin">
                      <thead>
                        <tr>
                          <th>الوقت</th>
                          <th>المسار</th>
                          <th>الحالة</th>
                          <th>الزمن</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activity.data.requests.map((request) => (
                          <tr key={request._id}>
                            <td className="whitespace-nowrap text-xs">{formatDateTime(request.timestamp)}</td>
                            <td dir="ltr" className="max-w-[220px] truncate text-start text-xs">
                              {request.method} {request.route}
                            </td>
                            <td>
                              <span className={statusBadgeClass(request.statusCode)} dir="ltr">
                                {request.statusCode}
                              </span>
                            </td>
                            <td dir="ltr" className="text-start text-xs">{formatDuration(request.durationMs)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Tabs.Panel>

          <Tabs.Panel when="sessions" value={tab}>
            {sessions.loading && <div className="h-40 animate-pulse rounded-xl bg-white/5" />}
            {sessions.error && <p className="alert alert-error">{sessions.error}</p>}
            {Array.isArray(sessions.data) &&
              (sessions.data.length === 0 ? (
                <p className="text-sm text-neutral-600">لا توجد جلسات لهذا المستخدم</p>
              ) : (
                <div className="table-wrap">
                  <table className="table-admin">
                    <thead>
                      <tr>
                        <th>البصمة</th>
                        <th>الدخول</th>
                        <th>آخر نشاط</th>
                        <th>IP</th>
                        <th>الحالة</th>
                        {superAdmin && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {sessions.data.map((session) => {
                        const meta = sessionStatusMeta(session.status);
                        return (
                          <tr key={session._id}>
                            <td dir="ltr" className="text-start font-mono text-xs">{session.fingerprint}</td>
                            <td className="whitespace-nowrap text-xs">{formatDateTime(session.createdAt)}</td>
                            <td className="whitespace-nowrap text-xs">{formatDateTime(session.lastSeenAt)}</td>
                            <td dir="ltr" className="text-start text-xs">{session.ip || '—'}</td>
                            <td><span className={badgeClass(meta.tone)}>{meta.label}</span></td>
                            {superAdmin && (
                              <td>
                                {session.status === 'active' && (
                                  <button
                                    type="button"
                                    className="btn-danger !px-2 !py-1 text-xs"
                                    onClick={() =>
                                      setAction({
                                        kind: 'revoke-session',
                                        payload: session._id,
                                        label: `إنهاء الجلسة ${session.fingerprint}`,
                                      })
                                    }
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
              ))}
          </Tabs.Panel>
        </>
      )}

      <ReasonDialog
        open={!!action}
        title={action?.label || ''}
        body="سيُسجل هذا الإجراء باسمك في سجل التدقيق غير القابل للتعديل."
        confirmLabel={action?.label || 'تأكيد'}
        busy={busy}
        onConfirm={runAction}
        onClose={() => setAction(null)}
      />
    </Drawer>
  );
}
