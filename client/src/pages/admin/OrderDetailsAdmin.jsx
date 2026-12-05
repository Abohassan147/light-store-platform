import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import { formatMoney } from '../../utils/money';
import { StatusBadge, PaymentBadge, statusLabels, paymentLabels } from '../../utils/orderStatus';
import { orderItems, orderItemsLabel, isCartOrder } from '../../utils/orderItems';
import OrderItemsTable, { OrderItemAnswers } from '../../components/OrderItemsTable';

const MIN_PAYABLE = 0.5;

// Admin badge palette for the customer-level card (configured per tier)
const TIER_BADGE = {
  '': 'bg-white/10 text-neutral-300 ring-white/20',
  gold: 'bg-gold/10 text-gold ring-gold/30',
  sky: 'bg-sky-500/10 text-sky-400 ring-sky-500/30',
  emerald: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30',
  violet: 'bg-violet-500/10 text-violet-400 ring-violet-500/30',
  rose: 'bg-rose-500/10 text-rose-400 ring-rose-500/30',
};

export default function OrderDetailsAdmin() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState('');
  const [notes, setNotes] = useState('');
  const [ticketUrl, setTicketUrl] = useState('');
  const [refundInput, setRefundInput] = useState('');
  const [message, setMessage] = useState(null); // { type, text }
  const [saving, setSaving] = useState('');
  // Customer-level explanation (paid count / net spend / current / next tier)
  const [levelReport, setLevelReport] = useState(null);
  // Manual pricing form — quote/starts_from/legacy orders (server recomputes)
  const [priceForm, setPriceForm] = useState({
    baseAmount: '',
    discountType: '',
    discountValue: '',
    note: '',
  });

  const loadLevelReport = () =>
    api
      .get(`/admin/orders/${id}/customer-level`)
      .then(({ data }) => setLevelReport(data))
      .catch(() => setLevelReport(null));

  useEffect(() => {
    api
      .get(`/admin/orders/${id}`)
      .then(({ data }) => {
        setOrder(data);
        setStatus(data.status);
        setNotes(data.adminNotes || '');
        setTicketUrl(data.discordTicketUrl || '');
        setRefundInput(data.refundedAmount > 0 ? String(data.refundedAmount) : '');
        setPriceForm((f) => ({
          ...f,
          baseAmount: data.pricing?.basePrice > 0 ? String(data.pricing.basePrice) : '',
          note: data.priceNote || '',
        }));
      })
      .catch(() => setFailed(true));
    loadLevelReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Display-only preview — the server recomputes and validates authoritatively
  const pricePreview = useMemo(() => {
    const base = Number(priceForm.baseAmount);
    if (!Number.isFinite(base) || base < MIN_PAYABLE) return null;
    let discount = 0;
    if (priceForm.discountType === 'percent') {
      discount = (base * (Number(priceForm.discountValue) || 0)) / 100;
    } else if (priceForm.discountType === 'amount') {
      discount = Number(priceForm.discountValue) || 0;
    }
    discount = Math.min(Math.max(0, discount), Math.max(0, base - MIN_PAYABLE));
    const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    return { base: round(base), discount: round(discount), final: round(base - discount) };
  }, [priceForm.baseAmount, priceForm.discountType, priceForm.discountValue]);

  const canSetPrice =
    order && !['paid', 'refunded'].includes(order.paymentStatus) && !order.paidAt;

  const lastPricing = order?.priceHistory?.length
    ? order.priceHistory[order.priceHistory.length - 1]
    : null;

  const approvePrice = async () => {
    setSaving('price');
    setMessage(null);
    try {
      const { data } = await api.patch(`/admin/orders/${id}/price`, {
        baseAmount: Number(priceForm.baseAmount),
        discountType: priceForm.discountType,
        discountValue: Number(priceForm.discountValue) || 0,
        note: priceForm.note,
        // Optimistic concurrency — the server rejects a stale version (409)
        pricingVersion: order.pricingVersion ?? 1,
      });
      setOrder(data);
      setStatus(data.status);
      setMessage({
        type: 'ok',
        text: '✔ تم اعتماد السعر — أصبح زر «ادفع الآن» متاحاً للعميل في صفحة طلبه',
      });
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'تعذر اعتماد السعر') });
    } finally {
      setSaving('');
    }
  };

  // Discord retry actions — server-side idempotent, safe to re-click
  const [discordResult, setDiscordResult] = useState(null); // { type, text }
  const discordAction = async (action, label) => {
    setSaving(action);
    setDiscordResult(null);
    try {
      const { data } = await api.post(`/admin/orders/${id}/discord/${action}`);
      setDiscordResult({ type: 'ok', text: `${label}: ${data.message}` });
      // Ticket retry may update the stored channel/url — refresh the order
      if (action === 'retry-ticket' && data.url) {
        setOrder((o) => ({ ...o, discordTicketUrl: data.url }));
        setTicketUrl(data.url);
      }
      // A role sync may change the customer's level — refresh the explanation
      if (action === 'sync-roles' || action === 'retry-customer-roles') loadLevelReport();
    } catch (err) {
      setDiscordResult({
        type: 'error',
        text: `${label}: ${apiErrorMessage(err, 'فشل تنفيذ الإجراء')}`,
      });
    } finally {
      setSaving('');
    }
  };

  // Partial refund: the order stays paid (still one eligible order) but the
  // tier math counts amount - refundedAmount. Full refunds go via the status.
  const saveRefundAmount = async () => {
    setSaving('refund');
    setMessage(null);
    try {
      const { data } = await api.patch(`/admin/orders/${id}/refund-amount`, {
        refundedAmount: Number(refundInput) || 0,
      });
      setOrder((o) => ({ ...o, ...data, user: o.user, service: o.service }));
      setMessage({ type: 'ok', text: 'تم تسجيل المبلغ المسترد وإعادة احتساب مستوى العميل' });
      loadLevelReport();
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'تعذر الحفظ') });
    } finally {
      setSaving('');
    }
  };

  const patch = async (path, body, label) => {
    setSaving(label);
    setMessage(null);
    try {
      const { data } = await api.patch(`/admin/orders/${id}/${path}`, body);
      setOrder((o) => ({ ...o, ...data, user: o.user, service: o.service }));
      setMessage({ type: 'ok', text: 'تم الحفظ بنجاح' });
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'تعذر الحفظ') });
    } finally {
      setSaving('');
    }
  };

  if (failed) return <p className="text-red-400">تعذر تحميل الطلب</p>;
  if (!order) return <Loader />;

  return (
    <div className="max-w-3xl">
      <nav className="mb-6 text-sm text-neutral-500">
        <Link to="/admin/orders" className="hover:text-gold">الطلبات</Link>
        <span className="mx-2">/</span>
        <span className="text-neutral-300" dir="ltr">{order.orderNumber}</span>
      </nav>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black gold-text" dir="ltr">{order.orderNumber}</h1>
          <p className="mt-1 text-sm text-neutral-400">{orderItemsLabel(order)}</p>
        </div>
        <StatusBadge status={order.status} />
      </div>

      {order.needsAdminReview && (
        <p className="mb-6 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm leading-relaxed text-red-400">
          🚨 <span className="font-extrabold">هذا الطلب يحتاج مراجعة يدوية:</span> وصل دفع من
          Stripe لا يطابق بيانات الطلب ولم يُعتمد تلقائياً.
          {order.adminReviewReason && (
            <span className="mt-1 block break-all text-xs text-red-300" dir="ltr">
              {order.adminReviewReason}
            </span>
          )}
        </p>
      )}

      <div className="space-y-6">
        {/* Customer + order info */}
        <div className="card">
          <h2 className="mb-4 font-extrabold text-white">معلومات الطلب</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-neutral-500">العميل</dt>
              <dd className="mt-0.5 font-bold text-white">
                {order.user?.globalName || order.user?.username || '—'}
                {order.user?.username && (
                  <span className="ms-2 text-xs text-neutral-500" dir="ltr">@{order.user.username}</span>
                )}
              </dd>
            </div>
            {order.user?.email && (
              <div>
                <dt className="text-neutral-500">البريد</dt>
                <dd className="mt-0.5 font-bold text-white" dir="ltr">{order.user.email}</dd>
              </div>
            )}
            <div>
              <dt className="text-neutral-500">حالة الدفع</dt>
              <dd className="mt-0.5 font-bold text-white">
                {paymentLabels[order.paymentStatus] || order.paymentStatus}
                {order.paymentProvider === 'stripe' && ' (Stripe)'}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">المبلغ</dt>
              {order.amount > 0 ? (
                <dd className="mt-0.5 font-bold text-gold" dir="ltr">
                  {formatMoney(order.amount, order.currency)}
                </dd>
              ) : (
                <dd className="mt-0.5 text-sm font-bold text-amber-400">لم يُحدد السعر بعد</dd>
              )}
              <dd className="mt-0.5 text-xs text-neutral-500">
                {order.paymentStatus === 'paid'
                  ? '✔ مدفوع'
                  : order.paymentStatus === 'refunded'
                    ? 'مسترد'
                    : order.status === 'cancelled' || order.paymentStatus === 'cancelled'
                      ? 'ملغي'
                      : order.paymentStatus === 'failed'
                        ? 'فشل الدفع'
                        : order.amount > 0
                          ? 'السعر معتمد — بانتظار الدفع'
                          : 'بانتظار التسعير من الإدارة'}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">التاريخ</dt>
              <dd className="mt-0.5 font-bold text-white">
                {new Date(order.createdAt).toLocaleString('ar-EG')}
              </dd>
            </div>
          </dl>

          {/* Price breakdown — snapshotted at creation/approval, independent
              of any later changes to the service or the coupon */}
          {order.pricing?.finalPrice > 0 && (
            <div className="mt-5 border-t border-white/5 pt-4">
              <h3 className="mb-3 text-sm font-extrabold text-white">تفصيل السعر (Snapshot)</h3>
              <dl className="max-w-xs space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-neutral-500">السعر الأساسي</dt>
                  <dd className="font-bold text-white" dir="ltr">
                    {formatMoney(order.pricing.basePrice, order.currency)}
                  </dd>
                </div>
                {order.pricing.serviceDiscountApplied && (
                  <div className="flex justify-between">
                    <dt className="text-neutral-500">
                      تخفيض مباشر ({order.pricing.serviceDiscountPercent}%)
                    </dt>
                    <dd className="font-bold text-red-400" dir="ltr">
                      -{formatMoney(order.pricing.serviceDiscountAmount, order.currency)}
                    </dd>
                  </div>
                )}
                {order.coupon?.code && (
                  <div className="flex justify-between">
                    <dt className="text-neutral-500">
                      كوبون <span className="font-black text-white" dir="ltr">{order.coupon.code}</span>
                    </dt>
                    <dd className="font-bold text-red-400" dir="ltr">
                      -{formatMoney(order.coupon.discountAmount, order.currency)}
                    </dd>
                  </div>
                )}
                {order.pricing.manualDiscountAmount > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-neutral-500">خصم يدوي (من الإدارة)</dt>
                    <dd className="font-bold text-red-400" dir="ltr">
                      -{formatMoney(order.pricing.manualDiscountAmount, order.currency)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-white/10 pt-1.5">
                  <dt className="font-bold text-neutral-300">السعر النهائي</dt>
                  <dd className="font-black text-gold" dir="ltr">
                    {formatMoney(order.pricing.finalPrice, order.currency)}
                  </dd>
                </div>
                {order.coupon?.code && (
                  <p className="pt-1 text-xs text-neutral-500">
                    احتساب استخدام الكوبون:{' '}
                    {order.coupon.usageCounted ? (
                      <span className="text-emerald-400">تم بعد تأكيد الدفع ✔</span>
                    ) : (
                      <span className="text-amber-400">لم يُحتسب بعد (بانتظار الدفع)</span>
                    )}
                  </p>
                )}
                {lastPricing && (
                  <p className="pt-1 text-xs text-neutral-500">
                    اعتمد السعر: <span className="font-bold text-white">{lastPricing.setByName || 'admin'}</span>
                    {lastPricing.at && ` — ${new Date(lastPricing.at).toLocaleString('ar-EG')}`}
                  </p>
                )}
                {order.priceNote && (
                  <p className="pt-1 text-xs text-neutral-500">
                    ملاحظة للعميل: <span className="text-neutral-300">{order.priceNote}</span>
                  </p>
                )}
              </dl>
            </div>
          )}
        </div>

        {/* Manual pricing — quote/starts_from/legacy orders. Hidden the moment
            the order is paid or refunded (corrections go through refunds). */}
        {canSetPrice && (
          <div className="card space-y-4">
            <div>
              <h2 className="font-extrabold text-white">
                {order.amount > 0 ? 'إعادة تسعير الطلب' : 'تحديد السعر النهائي'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                عند الاعتماد يتحول الطلب إلى «بانتظار الدفع» ويظهر للعميل زر «ادفع الآن» في صفحة
                طلبه. أي جلسة دفع قديمة تُلغى ولا يمكن الدفع بها.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="label">السعر الأساسي *</label>
                <input
                  className="input"
                  type="number"
                  min="0.5"
                  step="0.01"
                  dir="ltr"
                  value={priceForm.baseAmount}
                  onChange={(e) => setPriceForm((f) => ({ ...f, baseAmount: e.target.value }))}
                />
              </div>
              <div>
                <label className="label">خصم يدوي (اختياري)</label>
                <select
                  className="input"
                  value={priceForm.discountType}
                  onChange={(e) =>
                    setPriceForm((f) => ({ ...f, discountType: e.target.value, discountValue: '' }))
                  }
                >
                  <option value="">بدون خصم</option>
                  <option value="amount">مبلغ ثابت</option>
                  <option value="percent">نسبة مئوية %</option>
                </select>
              </div>
              {priceForm.discountType && (
                <div>
                  <label className="label">
                    {priceForm.discountType === 'percent' ? 'نسبة الخصم % (0 - 99)' : 'مبلغ الخصم'}
                  </label>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    step={priceForm.discountType === 'percent' ? '0.5' : '0.01'}
                    dir="ltr"
                    value={priceForm.discountValue}
                    onChange={(e) => setPriceForm((f) => ({ ...f, discountValue: e.target.value }))}
                  />
                </div>
              )}
            </div>
            <div>
              <label className="label">ملاحظة للعميل (اختياري — تظهر في صفحة طلبه)</label>
              <input
                className="input"
                value={priceForm.note}
                onChange={(e) => setPriceForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="مثال: السعر يشمل التعديلات المتفق عليها في التذكرة"
              />
            </div>
            {pricePreview ? (
              <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-400">
                معاينة: <span dir="ltr">{formatMoney(pricePreview.base, order.currency)}</span>
                {pricePreview.discount > 0 && (
                  <>
                    {' − '}
                    <span dir="ltr">{formatMoney(pricePreview.discount, order.currency)}</span>
                  </>
                )}
                {' ← '}
                <span className="font-black" dir="ltr">
                  {formatMoney(pricePreview.final, order.currency)}
                </span>
              </p>
            ) : (
              priceForm.baseAmount !== '' && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
                  ⚠ السعر الأساسي يجب أن يكون رقماً لا يقل عن {MIN_PAYABLE}
                </p>
              )
            )}
            <button
              type="button"
              disabled={saving === 'price' || !pricePreview}
              onClick={approvePrice}
              className="btn-gold px-6 py-2.5 text-sm"
            >
              {saving === 'price' ? 'جارٍ الاعتماد...' : '💳 اعتماد السعر وإنشاء طلب الدفع'}
            </button>
            {order.amount > 0 && order.paymentStatus === 'pending' && order.paymentProvider === 'stripe' && (
              <p className="rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-xs text-sky-400">
                🔗 رابط الدفع متاح حالياً للعميل في صفحة طلبه — إعادة الاعتماد تلغي الجلسة القديمة
                وتنشئ سعراً جديداً.
              </p>
            )}
          </div>
        )}

        {/* Stripe payment diagnostics */}
        {order.paymentProvider === 'stripe' && (
          <div className="card">
            <h2 className="mb-4 font-extrabold text-white">بيانات الدفع (Stripe)</h2>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-neutral-500">حالة الدفع</dt>
                <dd className="mt-0.5"><PaymentBadge paymentStatus={order.paymentStatus} /></dd>
              </div>
              <div>
                <dt className="text-neutral-500">تاريخ الدفع</dt>
                <dd className="mt-0.5 font-bold text-white">
                  {order.paidAt ? new Date(order.paidAt).toLocaleString('ar-EG') : '—'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-neutral-500">Checkout Session</dt>
                <dd className="mt-0.5 break-all text-xs text-neutral-400" dir="ltr">
                  {order.stripeSessionId || '—'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-neutral-500">Payment Intent</dt>
                <dd className="mt-0.5 break-all text-xs text-neutral-400" dir="ltr">
                  {order.stripePaymentIntentId || '—'}
                </dd>
              </div>
              {order.paymentFailureReason && (
                <div className="sm:col-span-2">
                  <dt className="text-neutral-500">سبب فشل الدفع</dt>
                  <dd className="mt-0.5 text-xs text-red-400" dir="ltr">
                    {order.paymentFailureReason}
                  </dd>
                </div>
              )}
              {order.stripeLastEventType && (
                <>
                  <div>
                    <dt className="text-neutral-500">آخر حدث من Stripe</dt>
                    <dd className="mt-0.5 text-xs font-bold text-white" dir="ltr">
                      {order.stripeLastEventType}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">وقت آخر حدث</dt>
                    <dd className="mt-0.5 text-xs font-bold text-white">
                      {order.stripeLastEventAt
                        ? new Date(order.stripeLastEventAt).toLocaleString('ar-EG')
                        : '—'}
                    </dd>
                  </div>
                </>
              )}
            </dl>
            {(order.paymentStatus === 'paid' || order.refundedAmount > 0) && (
              <div className="mt-4 border-t border-white/5 pt-4">
                <label className="label">مبلغ مسترد جزئياً (اختياري)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="input !w-40"
                    type="number"
                    min="0"
                    max={order.amount || 0}
                    step="0.01"
                    dir="ltr"
                    value={refundInput}
                    onChange={(e) => setRefundInput(e.target.value)}
                    placeholder="0.00"
                    disabled={order.paymentStatus !== 'paid'}
                  />
                  <button
                    type="button"
                    disabled={saving === 'refund' || order.paymentStatus !== 'paid'}
                    onClick={saveRefundAmount}
                    className="btn-gold px-4 py-2 text-xs"
                  >
                    {saving === 'refund' ? '...' : 'حفظ المبلغ المسترد'}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-500">
                  يبقى الطلب مدفوعاً ويُحتسب صافي الإنفاق (المبلغ − المسترد) في مستويات
                  العملاء. للاسترجاع الكامل غيّر حالة الطلب إلى «مسترجع».
                </p>
              </div>
            )}
            {order.paymentStatus === 'pending' && (
              <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-400">
                لم يصل تأكيد الدفع من Stripe بعد. إذا دفع العميل فعلاً، تأكد أن مستمع الويب هوك
                يعمل وأن STRIPE_WEBHOOK_SECRET مطابق لمصدر الأحداث — الطلب لا يُعتبر مدفوعاً
                إلا عبر ويب هوك موقّع من Stripe.
                {!order.stripeLastEventType && ' لم يُسجَّل أي حدث ويب هوك لهذا الطلب حتى الآن.'}
              </p>
            )}
          </div>
        )}

        {/* Cart lines — renders nothing for a single-service order */}
        {isCartOrder(order) && (
          <div className="card">
            <OrderItemsTable order={order} divider={false} />
          </div>
        )}

        {/* Answers + note */}
        {(orderItems(order).some((i) => i.answers?.length) || order.customerNote) && (
          <div className="card">
            <h2 className="mb-4 font-extrabold text-white">تفاصيل العميل</h2>
            <OrderItemAnswers order={order} title="" />
            {order.customerNote && (
              <dl className="mt-3 space-y-3 text-sm">
                <div>
                  <dt className="text-neutral-500">ملاحظات العميل</dt>
                  <dd className="mt-0.5 whitespace-pre-line text-neutral-300">{order.customerNote}</dd>
                </div>
              </dl>
            )}
          </div>
        )}

        {/* Policy acceptance proof */}
        <div className="card">
          <h2 className="mb-4 font-extrabold text-white">إثبات الموافقة على السياسات</h2>
          {order.policyAcceptance ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-neutral-500">الموافقة على شروط الخدمة</dt>
                <dd className={`mt-0.5 font-bold ${order.policyAcceptance.acceptedTerms ? 'text-emerald-400' : 'text-red-400'}`}>
                  {order.policyAcceptance.acceptedTerms ? 'نعم ✔' : 'لا ✖'}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">الموافقة على سياسة الاسترجاع</dt>
                <dd className={`mt-0.5 font-bold ${order.policyAcceptance.acceptedRefundPolicy ? 'text-emerald-400' : 'text-red-400'}`}>
                  {order.policyAcceptance.acceptedRefundPolicy ? 'نعم ✔' : 'لا ✖'}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">إصدار شروط الخدمة</dt>
                <dd className="mt-0.5 font-bold text-white" dir="ltr">v{order.policyAcceptance.termsVersion}</dd>
              </div>
              <div>
                <dt className="text-neutral-500">إصدار سياسة الاسترجاع</dt>
                <dd className="mt-0.5 font-bold text-white" dir="ltr">v{order.policyAcceptance.refundVersion}</dd>
              </div>
              <div>
                <dt className="text-neutral-500">وقت الموافقة</dt>
                <dd className="mt-0.5 font-bold text-white">
                  {new Date(order.policyAcceptance.acceptedAt).toLocaleString('ar-EG')}
                </dd>
              </div>
              {order.policyAcceptance.ipAddress && (
                <div>
                  <dt className="text-neutral-500">عنوان IP</dt>
                  <dd className="mt-0.5 break-all font-bold text-white" dir="ltr">
                    {order.policyAcceptance.ipAddress}
                  </dd>
                </div>
              )}
              {order.policyAcceptance.userAgent && (
                <div className="sm:col-span-2">
                  <dt className="text-neutral-500">User Agent</dt>
                  <dd className="mt-0.5 break-all text-xs text-neutral-400" dir="ltr">
                    {order.policyAcceptance.userAgent}
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-sm text-neutral-500">
              طلب قديم — أُنشئ قبل تفعيل نظام الموافقة على السياسات
            </p>
          )}
        </div>

        {/* Discord actions — idempotent retries; never touch payment state */}
        <div className="card space-y-4">
          <div>
            <h2 className="font-extrabold text-white">إجراءات Discord</h2>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500">
              إعادة محاولة آمنة: لا تغيّر حالة الدفع، لا تنشئ عملية دفع جديدة، والضغط المتكرر لا
              يكرر المنح. كل عملية تُسجَّل في سجلات الإدارة والرتب.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={!!saving}
              onClick={() => discordAction('retry-ticket', 'التذكرة')}
              className="btn-gold px-4 py-2 text-xs"
            >
              {saving === 'retry-ticket' ? '...' : '🎫 إعادة محاولة إنشاء التذكرة'}
            </button>
            <button
              type="button"
              disabled={!!saving || order.paymentStatus !== 'paid'}
              onClick={() => discordAction('retry-service-role', 'رتبة الخدمة')}
              className="btn-gold px-4 py-2 text-xs"
              title={order.paymentStatus !== 'paid' ? 'متاح للطلبات المدفوعة فقط' : ''}
            >
              {saving === 'retry-service-role' ? '...' : '🎖️ إعادة منح رتبة الخدمة'}
            </button>
            <button
              type="button"
              disabled={!!saving || order.paymentStatus !== 'paid'}
              onClick={() => discordAction('retry-customer-roles', 'رتب العميل')}
              className="btn-gold px-4 py-2 text-xs"
              title={order.paymentStatus !== 'paid' ? 'متاح للطلبات المدفوعة فقط' : ''}
            >
              {saving === 'retry-customer-roles' ? '...' : '👤 إعادة منح Customer / Paid Customer'}
            </button>
            <button
              type="button"
              disabled={!!saving}
              onClick={() => discordAction('sync-roles', 'مزامنة الرتب')}
              className="btn-gold px-4 py-2 text-xs"
            >
              {saving === 'sync-roles' ? '...' : '🔄 مزامنة رتب العميل حسب طلباته'}
            </button>
          </div>
          {discordResult && (
            <p
              className={`rounded-lg border px-4 py-2.5 text-sm ${
                discordResult.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-red-500/30 bg-red-500/10 text-red-400'
              }`}
            >
              {discordResult.text}
            </p>
          )}
        </div>

        {/* Customer level — how this order's customer qualifies */}
        {levelReport && (
          <div className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-extrabold text-white">مستوى العميل</h2>
                <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                  يُحتسب من الطلبات المدفوعة غير المسترجعة، وصافي الإنفاق بعد الخصومات
                  والمبالغ المستردة جزئياً. المستوى يتطلب تحقيق الشرطين معاً.
                </p>
              </div>
              <button
                type="button"
                disabled={!!saving || !levelReport.hasDiscordId}
                onClick={() => discordAction('sync-roles', 'إعادة الاحتساب')}
                title={!levelReport.hasDiscordId ? 'هذا العميل بلا حساب Discord مرتبط' : ''}
                className="btn-gold px-4 py-2 text-xs"
              >
                {saving === 'sync-roles' ? '...' : '🔄 إعادة احتساب المستوى ومزامنة الرتبة'}
              </button>
            </div>

            <dl className="grid gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-neutral-500">الطلبات المدفوعة المؤهلة</dt>
                <dd className="mt-0.5 font-black text-white" dir="ltr">
                  {levelReport.stats?.paidOrders ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">صافي الإنفاق المؤهل</dt>
                <dd className="mt-0.5 font-black text-gold" dir="ltr">
                  {formatMoney(levelReport.stats?.totalSpent || 0, order.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">المستوى الحالي</dt>
                <dd className="mt-0.5">
                  {levelReport.current ? (
                    (() => {
                      const cur = levelReport.levels.find((l) => l.key === levelReport.current);
                      return (
                        <span className={`badge ring-1 ${TIER_BADGE[cur?.badgeColor] || TIER_BADGE['']}`}>
                          {cur?.displayName || levelReport.current}
                        </span>
                      );
                    })()
                  ) : (
                    <span className="text-neutral-400">بدون مستوى</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">المستوى التالي</dt>
                <dd className="mt-0.5 text-xs leading-relaxed">
                  {levelReport.next ? (
                    <>
                      <span className="font-bold text-white">{levelReport.next.displayName}</span>
                      <span className="block text-neutral-400">
                        {levelReport.next.missingOrders > 0 &&
                          `ينقصه ${levelReport.next.missingOrders} طلب مدفوع`}
                        {levelReport.next.missingOrders > 0 &&
                          levelReport.next.missingSpent > 0 &&
                          ' و'}
                        {levelReport.next.missingSpent > 0 &&
                          `${formatMoney(levelReport.next.missingSpent, order.currency)} إنفاق`}
                        {levelReport.next.missingOrders <= 0 &&
                          levelReport.next.missingSpent <= 0 &&
                          'مستوفى — أعد المزامنة'}
                      </span>
                    </>
                  ) : (
                    <span className="text-neutral-400">لا يوجد مستوى أعلى مفعّل</span>
                  )}
                </dd>
              </div>
            </dl>

            {levelReport.levels?.some((l) => l.enabled) ? (
              <div className="space-y-1.5 border-t border-white/5 pt-3">
                {levelReport.levels
                  .filter((l) => l.enabled)
                  .map((l) => (
                    <div
                      key={l.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-night/40 px-3 py-2 text-xs"
                    >
                      <span className="flex items-center gap-2">
                        <span className={`badge ring-1 ${TIER_BADGE[l.badgeColor] || TIER_BADGE['']}`}>
                          {l.displayName}
                        </span>
                        {l.earned ? (
                          <span className="font-bold text-emerald-400">مستوفى ✔</span>
                        ) : (
                          <span className="text-neutral-500">غير مستوفى</span>
                        )}
                        {!l.roleId && (
                          <span className="text-amber-400">⚠ بلا رتبة Discord مضبوطة</span>
                        )}
                      </span>
                      <span className="text-neutral-400" dir="ltr">
                        ≥ {l.minimumPaidOrders} طلب · ≥ {formatMoney(l.minimumTotalSpent, order.currency)}
                      </span>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="border-t border-white/5 pt-3 text-xs text-neutral-500">
                لا توجد مستويات مفعّلة — فعّلها من إعدادات الموقع ← مستويات العملاء.
              </p>
            )}
          </div>
        )}

        {/* Management */}
        <div className="card space-y-5">
          <h2 className="font-extrabold text-white">إدارة الطلب</h2>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <label className="label">الحالة</label>
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                {Object.entries(statusLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={saving === 'status' || status === order.status}
              onClick={() => patch('status', { status }, 'status')}
              className="btn-gold px-5 py-2.5 text-sm"
            >
              {saving === 'status' ? '...' : 'تحديث الحالة'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <label className="label">رابط تذكرة الديسكورد لهذا الطلب</label>
              <input
                className="input"
                dir="ltr"
                value={ticketUrl}
                onChange={(e) => setTicketUrl(e.target.value)}
                placeholder="https://discord.com/channels/..."
              />
            </div>
            <button
              type="button"
              disabled={saving === 'ticket'}
              onClick={() => patch('discord-ticket', { discordTicketUrl: ticketUrl }, 'ticket')}
              className="btn-gold px-5 py-2.5 text-sm"
            >
              {saving === 'ticket' ? '...' : 'حفظ الرابط'}
            </button>
          </div>

          <div>
            <label className="label">ملاحظات الإدارة (لا تظهر للعميل)</label>
            <textarea
              className="input min-h-28"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <button
              type="button"
              disabled={saving === 'notes'}
              onClick={() => patch('notes', { adminNotes: notes }, 'notes')}
              className="btn-gold mt-3 px-5 py-2.5 text-sm"
            >
              {saving === 'notes' ? '...' : 'حفظ الملاحظات'}
            </button>
          </div>

          {message && (
            <p
              className={`rounded-lg border px-4 py-2.5 text-sm ${
                message.type === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-red-500/30 bg-red-500/10 text-red-400'
              }`}
            >
              {message.text}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
