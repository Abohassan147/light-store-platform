import { useState } from 'react';
import api, { apiErrorMessage } from '../../../api/axios';
import useResource from '../../../components/admin/useResource';
import DataToolbar from '../../../components/admin/DataToolbar';
import FilterChips from '../../../components/admin/FilterChips';
import Pagination from '../../../components/admin/Pagination';
import EmptyState from '../../../components/EmptyState';
import Drawer from '../../../components/admin/Drawer';
import Ico from '../../../components/admin/Ico';
import { useToast } from '../../../components/ToastProvider';
import { useConfirm } from '../../../components/admin/ConfirmDialog';
import {
  badgeClass,
  cleanParams,
  eventTypeLabel,
  formatDateTime,
  severityMeta,
} from '../../../lib/monitoring';
import RangeButtons, { RANGE_LABEL } from './RangeButtons';

/* Security events: the persistent record behind the Discord security channel.
   Review state lives on the event (reviewed/by/at + internal note) so the
   team can tell handled incidents from open ones — the "بانتظار المراجعة"
   filter is the default working view. */

const SEVERITY_OPTIONS = [
  { value: '', label: 'كل الدرجات' },
  { value: 'info', label: 'معلومة' },
  { value: 'low', label: 'منخفضة' },
  { value: 'medium', label: 'متوسطة' },
  { value: 'high', label: 'عالية' },
  { value: 'critical', label: 'حرجة' },
];
const REVIEWED_OPTIONS = [
  { value: '', label: 'الكل' },
  { value: 'no', label: 'بانتظار المراجعة' },
  { value: 'yes', label: 'تمت مراجعتها' },
];

export default function SecurityTab({ params, setParam, setParamsBulk, meta, superAdmin }) {
  const toast = useToast();
  const confirm = useConfirm();
  const severity = params.get('severity') || '';
  const type = params.get('type') || '';
  const reviewed = params.get('reviewed') || '';
  const range = params.get('range') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const openId = params.get('event') || '';
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const events = useResource(
    () =>
      api
        .get('/admin/monitoring/security-events', {
          params: cleanParams({ severity, type, reviewed, range, from, to, page }),
        })
        .then(({ data }) => data),
    [severity, type, reviewed, range, from, to, page]
  );

  const items = events.data?.items || [];
  const active = items.find((e) => e._id === openId) || null;

  const typeOptions = [
    { value: '', label: 'كل الأنواع' },
    ...(meta?.eventTypes || []).map((t) => ({ value: t, label: eventTypeLabel(t) })),
  ];

  const chips = [
    severity && { key: 'severity', label: SEVERITY_OPTIONS.find((o) => o.value === severity)?.label, onClear: () => setParam('severity', '') },
    type && { key: 'type', label: eventTypeLabel(type), onClear: () => setParam('type', '') },
    reviewed && { key: 'reviewed', label: REVIEWED_OPTIONS.find((o) => o.value === reviewed)?.label, onClear: () => setParam('reviewed', '') },
  ].filter(Boolean);

  const saveReview = async (event, nextReviewed) => {
    setBusy(true);
    try {
      const { data } = await api.patch(`/admin/monitoring/security-events/${event._id}`, {
        reviewed: nextReviewed,
        ...(note.trim() ? { internalNote: note.trim() } : {}),
      });
      events.setData((current) =>
        current
          ? { ...current, items: current.items.map((e) => (e._id === data._id ? data : e)) }
          : current
      );
      setNote('');
      toast.success(nextReviewed ? 'تمت المراجعة' : 'أُعيد فتح الحدث');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر تحديث الحدث'));
    } finally {
      setBusy(false);
    }
  };

  /* Bulk review = "everything I am looking at": the request carries the SAME
     filters the list was fetched with (server builds one filter for both),
     scoped to open events only. Deliberately not "all-time everything" — the
     visible range/type/severity is the admin's statement of what was
     actually looked at, and there is no bulk undo. */
  const openInView = items.filter((e) => !e.reviewed).length;
  const reviewedFilterHidesOpen = reviewed === 'yes';
  const reviewAll = async () => {
    const scope = [
      RANGE_LABEL[range] || (from || to ? 'المدى المخصص' : RANGE_LABEL['30d']),
      severity && SEVERITY_OPTIONS.find((o) => o.value === severity)?.label,
      type && eventTypeLabel(type),
    ]
      .filter(Boolean)
      .join(' · ');
    const ok = await confirm({
      title: 'تعليم كل الأحداث المفتوحة كمُراجَعة؟',
      body: `سيُعلَّم كل حدث مفتوح ضمن الفلاتر الحالية (${scope}) — بما فيها الصفحات غير المعروضة — باسمك ووقت الآن. لا يوجد تراجع جماعي؛ يمكن إعادة فتح أي حدث يدوياً.`,
      confirmLabel: 'تعليم الكل كمُراجَع',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await api.post('/admin/monitoring/security-events/review-all', {
        ...cleanParams({ severity, type, range, from, to }),
      });
      toast.success(`تم تعليم ${data.reviewed} حدث كمُراجَع`);
      events.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر تنفيذ المراجعة الجماعية'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <RangeButtons params={params} setParamsBulk={setParamsBulk} defaultRange="30d" />

      <DataToolbar
        filters={[
          { key: 'reviewed', label: 'المراجعة', value: reviewed, options: REVIEWED_OPTIONS, onChange: (v) => setParam('reviewed', v) },
          { key: 'severity', label: 'الخطورة', value: severity, options: SEVERITY_OPTIONS, onChange: (v) => setParam('severity', v) },
          { key: 'type', label: 'النوع', value: type, options: typeOptions, onChange: (v) => setParam('type', v) },
        ]}
        right={
          <span className="flex flex-wrap items-center gap-2">
            {(events.data?.openCount || 0) > 0 && (
              <span className="badge badge-danger">
                {events.data.openCount} حدث مهم بانتظار المراجعة
              </span>
            )}
            {superAdmin && openInView > 0 && !reviewedFilterHidesOpen && (
              <button
                type="button"
                className="btn-quiet !py-1.5 text-xs"
                disabled={busy || events.loading}
                onClick={reviewAll}
                title="يعلّم كل الأحداث المفتوحة ضمن الفلاتر الحالية (كل الصفحات) كمُراجَعة"
              >
                <Ico name="success" className="me-1 h-3.5 w-3.5" />
                تعليم الكل كمُراجَع
              </button>
            )}
          </span>
        }
      />

      <FilterChips chips={chips} onClearAll={() => setParamsBulk(Object.fromEntries(chips.map((c) => [c.key, ''])))} />

      {events.error && <p className="alert alert-error mb-4">{events.error}</p>}

      {events.loading && !events.data ? (
        <div className="h-64 animate-pulse rounded-xl bg-white/5" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Ico name="success" />}
          title="لا توجد أحداث أمنية مطابقة"
          description="لا شيء يستدعي الانتباه في هذا النطاق — وهذا خبر جيد"
        />
      ) : (
        <div className="table-wrap">
          <table className="table-admin">
            <thead>
              <tr>
                <th>الخطورة</th>
                <th>النوع</th>
                <th>الوصف</th>
                <th>المستخدم</th>
                <th>IP</th>
                <th>الوقت</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {items.map((event) => {
                const sev = severityMeta(event.severity);
                return (
                  <tr
                    key={event._id}
                    className="cursor-pointer"
                    onClick={() => setParam('event', event._id)}
                  >
                    <td><span className={badgeClass(sev.tone)}>{sev.label}</span></td>
                    <td className="whitespace-nowrap text-xs font-bold">{eventTypeLabel(event.type)}</td>
                    <td className="max-w-[280px] truncate text-xs text-neutral-300">
                      {event.description}
                      {event.occurrences > 1 && (
                        <span className="ms-1 badge badge-muted" dir="ltr">×{event.occurrences}</span>
                      )}
                    </td>
                    <td className="max-w-[120px] truncate text-xs">
                      {event.user ? event.user.globalName || event.user.username : '—'}
                    </td>
                    <td dir="ltr" className="text-start text-xs">{event.ip || '—'}</td>
                    <td className="whitespace-nowrap text-xs text-neutral-400">{formatDateTime(event.timestamp)}</td>
                    <td>
                      {event.reviewed ? (
                        <span className="badge badge-ok">تمت المراجعة</span>
                      ) : (
                        <span className="badge badge-warn">مفتوح</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        page={events.data?.page || 1}
        pages={events.data?.pages || 1}
        total={events.data?.total}
        onPage={(next) => setParam('page', String(next))}
      />

      <Drawer
        open={!!active}
        onClose={() => setParam('event', '')}
        title={active ? eventTypeLabel(active.type) : ''}
        subtitle={active ? formatDateTime(active.timestamp) : ''}
        size="xl"
      >
        {active && (
          <>
            <div className="panel mb-4 space-y-2 text-sm">
              <p className="flex items-center justify-between gap-3">
                <span className="text-neutral-500">الخطورة</span>
                <span className={badgeClass(severityMeta(active.severity).tone)}>
                  {severityMeta(active.severity).label}
                </span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">الوصف</span>
                <span className="min-w-0 text-end">{active.description || '—'}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">المسار</span>
                <span dir="ltr" className="min-w-0 truncate text-xs">{active.route || '—'}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-neutral-500">IP</span>
                <span dir="ltr">{active.ip || '—'}</span>
              </p>
              {active.occurrences > 1 && (
                <p className="flex justify-between gap-3">
                  <span className="text-neutral-500">تكرارات مدموجة</span>
                  <span dir="ltr">{active.occurrences}</span>
                </p>
              )}
              {active.reviewed && (
                <p className="flex justify-between gap-3">
                  <span className="text-neutral-500">راجعها</span>
                  <span>{active.reviewedBy} — {formatDateTime(active.reviewedAt)}</span>
                </p>
              )}
              {active.internalNote && (
                <p className="flex justify-between gap-3">
                  <span className="text-neutral-500">ملاحظة داخلية</span>
                  <span className="min-w-0 text-end">{active.internalNote}</span>
                </p>
              )}
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              {active.user && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setParamsBulk({ tab: 'users', user: active.user._id, event: '' })}
                >
                  فتح المستخدم
                </button>
              )}
              {active.requestId && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setParamsBulk({ tab: 'requests', req: active.requestId, event: '' })}
                >
                  فتح الطلب المرتبط
                </button>
              )}
            </div>

            <label className="label" htmlFor="security-note">ملاحظة داخلية (اختيارية)</label>
            <textarea
              id="security-note"
              className="input mb-3 min-h-[70px]"
              placeholder={active.internalNote || 'أضف ملاحظة للفريق…'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
            <div className="flex justify-end gap-2">
              {active.reviewed ? (
                <button type="button" className="btn-quiet" disabled={busy} onClick={() => saveReview(active, false)}>
                  إعادة فتح
                </button>
              ) : (
                <button type="button" className="btn-primary" disabled={busy} onClick={() => saveReview(active, true)}>
                  وضع علامة «تمت المراجعة»
                </button>
              )}
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
}
