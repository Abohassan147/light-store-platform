import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../../api/axios';
import Drawer from '../../../components/admin/Drawer';
import Tabs from '../../../components/admin/Tabs';
import FormSection from '../../../components/admin/FormSection';
import ImageUploadField from '../../../components/admin/ImageUploadField';
import { useToast } from '../../../components/ToastProvider';
import Ico from '../../../components/admin/Ico';
import { CART_MAX_QTY_PER_LINE } from '../../../lib/cartLimits';
import {
  EMPTY_FORM,
  EMPTY_QUESTION,
  applyPriceType,
  discountPreview,
  pricingConfigWarning,
  derivedPriceLabel,
  dependsOnLegacyPriceText,
  toForm,
  toPayload,
  validateForm,
  invalidTabs,
  stockConfigWarning,
  baselineConfigWarning,
  QUESTION_TYPE_OPTIONS,
  questionNeedsOptions,
} from '../../../lib/serviceForm';

/* The product editor.

   Replaces a single ~400-line scroll of eight sections. Everything needed to
   create a VALID product now lives on the first tab, so a new product is
   savable without visiting another one; the fields an admin sets once (SEO
   overrides, Discord role ids) are behind their own tabs and out of the way.

   Tabs carrying a validation error get a red dot — a 400 about a field on the
   SEO tab used to be invisible while the admin stared at the first tab. */

const TABS = [
  { key: 'basic', label: 'أساسي' },
  { key: 'image', label: 'صورة' },
  { key: 'pricing', label: 'تسعير وخصم' },
  { key: 'stock', label: 'مخزون وتقييم' },
  { key: 'details', label: 'تفاصيل' },
  { key: 'questions', label: 'أسئلة الطلب' },
  { key: 'discord', label: 'ديسكورد' },
  { key: 'seo', label: 'SEO' },
  { key: 'english', label: 'English (اختياري)' },
];

/* Options as removable chips: type, press Enter, chip appears. Replaces the
   comma-separated input where the array→join(',')→split(',') round-trip ate
   the comma the instant it was typed, making it impossible to add a second
   option. */
function OptionChipsInput({ value = [], onChange, placeholder, disabled, dir, className = '' }) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const text = draft.trim();
    if (!text) return;
    onChange([...value, text]);
    setDraft('');
  };
  return (
    <div
      className={`input-sm flex flex-wrap items-center gap-1.5 ${disabled ? 'opacity-40' : ''} ${className}`}
      dir={dir}
    >
      {value.map((opt, i) => (
        <span
          key={`${opt}-${i}`}
          className="flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-xs text-neutral-200"
        >
          {opt}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
            className="text-neutral-400 transition hover:text-red-400"
            aria-label={`حذف ${opt}`}
          >
            ×
          </button>
        </span>
      ))}
      <input
        className="min-w-20 flex-1 bg-transparent text-sm text-neutral-200 placeholder-neutral-500 outline-none disabled:cursor-not-allowed"
        value={draft}
        disabled={disabled}
        placeholder={value.length ? '' : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault(); // keep the drawer form from submitting
            commit();
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}

export default function ServiceDrawer({
  open,
  service, // null = create mode
  categories = [],
  defaultCategory = '',
  onClose,
  onSaved,
}) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [tab, setTab] = useState('basic');
  const [saving, setSaving] = useState(false);
  const [pendingImage, setPendingImage] = useState(null);
  const [showErrors, setShowErrors] = useState(false);
  const [entity, setEntity] = useState(null);

  const editingId = service?._id || null;

  // Reset whenever the drawer opens on a different record
  useEffect(() => {
    if (!open) return;
    setForm(service ? toForm(service) : { ...EMPTY_FORM, category: defaultCategory });
    setEntity(service || null);
    setTab('basic');
    setPendingImage(null);
    setShowErrors(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingId]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const errors = useMemo(() => validateForm(form), [form]);
  const badTabs = useMemo(() => invalidTabs(errors), [errors]);
  const preview = useMemo(() => discountPreview(form), [form]);
  const warning = pricingConfigWarning(form);
  const stockWarning = stockConfigWarning(form);
  const baselineWarning = baselineConfigWarning(form);

  /* Dirty check against the ORIGINAL document, so closing an untouched drawer
     never nags — comparing to EMPTY_FORM would flag every edit session. */
  const isDirty = useMemo(() => {
    const original = service ? toForm(service) : { ...EMPTY_FORM, category: defaultCategory };
    return JSON.stringify(form) !== JSON.stringify(original) || Boolean(pendingImage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, service, defaultCategory, pendingImage]);

  const tabsWithState = TABS.map((t) => ({
    ...t,
    invalid: showErrors && badTabs.has(t.key),
    badge: t.key === 'questions' ? form.orderQuestions.length : undefined,
  }));

  const handleSave = async (e) => {
    e.preventDefault();
    setShowErrors(true);

    if (Object.keys(errors).length > 0) {
      // Jump to the first tab that actually has a problem
      const firstBad = TABS.find((t) => badTabs.has(t.key));
      if (firstBad) setTab(firstBad.key);
      toast.error('راجع الحقول المطلوبة — التبويبات التي بها أخطاء عليها نقطة حمراء');
      return;
    }

    setSaving(true);
    try {
      const payload = toPayload(form);
      const { data: saved } = editingId
        ? await api.put(`/admin/services/${editingId}`, payload)
        : await api.post('/admin/services', payload);

      /* Create mode holds the chosen file until the record exists, then
         uploads it. A failed upload must NOT discard the saved product — it
         is reported and the admin can retry from the image tab. */
      if (!editingId && pendingImage) {
        const fd = new FormData();
        fd.append('image', pendingImage);
        if (form.imageAlt) fd.append('imageAlt', form.imageAlt);
        try {
          await api.post(`/admin/services/${saved._id}/image`, fd);
        } catch (err) {
          toast.error(
            apiErrorMessage(err, 'حُفظ المنتج لكن تعذر رفع الصورة — افتح تعديله وارفعها مجدداً')
          );
          onSaved?.(saved);
          onClose?.();
          return;
        }
      }

      toast.success(editingId ? 'تم تحديث المنتج' : 'تمت إضافة المنتج');
      onSaved?.(saved);
      onClose?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حفظ المنتج'));
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (key) => (showErrors && errors[key] ? errors[key] : '');

  return (
    <Drawer
      open={open}
      onClose={onClose}
      isDirty={isDirty}
      title={editingId ? 'تعديل المنتج' : 'منتج جديد'}
      subtitle={editingId ? service?.title : 'كل الحقول المطلوبة في تبويب «أساسي»'}
      size="3xl"
      footer={
        <>
          {isDirty && <span className="me-auto text-xs text-amber-400">تعديلات غير محفوظة</span>}
          <button type="button" className="btn-quiet" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" form="service-form" disabled={saving} className="btn-primary">
            {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة المنتج'}
          </button>
        </>
      }
    >
      <form id="service-form" onSubmit={handleSave}>
        <Tabs tabs={tabsWithState} value={tab} onChange={setTab} className="mb-5" />

        {/* ---------- أساسي ---------- */}
        <Tabs.Panel when="basic" value={tab}>
          <div className="space-y-4">
            <div>
              <label className="label">اسم المنتج *</label>
              <input
                className="input"
                value={form.title}
                onChange={(e) => set('title', e.target.value)}
              />
              {fieldError('title') && <p className="field-hint text-red-400">{fieldError('title')}</p>}
            </div>

            <div>
              <label className="label">التصنيف *</label>
              <select
                className="input"
                value={form.category}
                onChange={(e) => set('category', e.target.value)}
              >
                <option value="">— اختر التصنيف —</option>
                {categories.map((c) => (
                  <option key={c._id} value={c._id}>
                    {/* Section prefix, so the admin sees WHERE the product lands */}
                    {c.group ? `${c.group} › ${c.name}` : c.name}
                  </option>
                ))}
              </select>
              {fieldError('category') && (
                <p className="field-hint text-red-400">{fieldError('category')}</p>
              )}
            </div>

            <div>
              <label className="label">الوصف المختصر *</label>
              <textarea
                className="input min-h-20"
                value={form.shortDescription}
                onChange={(e) => set('shortDescription', e.target.value)}
              />
              {fieldError('shortDescription') && (
                <p className="field-hint text-red-400">{fieldError('shortDescription')}</p>
              )}
            </div>

            <div className="flex flex-wrap gap-5">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.available}
                  onChange={(e) => set('available', e.target.checked)}
                  className="h-4 w-4 accent-gold"
                />
                متاح للطلب
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(e) => set('featured', e.target.checked)}
                  className="h-4 w-4 accent-gold"
                />
                مميّز (يظهر في الرئيسية)
              </label>
            </div>

            <FormSection title="الوصف الكامل والرابط" collapsible defaultOpen={false}>
              <div className="space-y-4">
                <div>
                  <label className="label">الوصف الكامل</label>
                  <textarea
                    className="input min-h-32"
                    value={form.fullDescription}
                    onChange={(e) => set('fullDescription', e.target.value)}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="label">الرابط (slug) — فارغ = تلقائي</label>
                    <input
                      className="input"
                      dir="ltr"
                      value={form.slug}
                      onChange={(e) => set('slug', e.target.value)}
                      placeholder="custom-discord-bot"
                    />
                  </div>
                  <div>
                    <label className="label">ترتيب العرض (الأصغر أولاً)</label>
                    <input
                      className="input"
                      type="number"
                      dir="ltr"
                      value={form.sortOrder}
                      onChange={(e) => set('sortOrder', e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </FormSection>
          </div>
        </Tabs.Panel>

        {/* ---------- صورة ---------- */}
        <Tabs.Panel when="image" value={tab}>
          <ImageUploadField
            api={api}
            entity={entity}
            uploadPath={editingId ? `/admin/services/${editingId}/image` : ''}
            imageAlt={form.imageAlt}
            onAltChange={(v) => set('imageAlt', v)}
            onUploaded={(updated) => {
              setEntity(updated);
              set('image', updated.image || '');
              onSaved?.(updated, { silent: true });
              toast.success('تم تحديث الصورة');
            }}
            onPendingFile={setPendingImage}
          />
          <p className="field-hint">
            بطاقة المنتج في المتجر تقصّ الصورة إلى نسبة 16:9 — اختر صورة يتحمّل موضوعها القص.
          </p>
        </Tabs.Panel>

        {/* ---------- تسعير وخصم ---------- */}
        <Tabs.Panel when="pricing" value={tab}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">نوع التسعير *</label>
                <select
                  className="input"
                  value={form.priceType}
                  onChange={(e) => setForm((f) => applyPriceType(f, e.target.value))}
                >
                  <option value="fixed">سعر ثابت</option>
                  <option value="starts_from">يبدأ من (حد أدنى)</option>
                  <option value="quote">عرض سعر (حسب الطلب)</option>
                </select>
              </div>
              <div>
                <label className="label">مدة التسليم</label>
                <input
                  className="input"
                  value={form.deliveryTime}
                  onChange={(e) => set('deliveryTime', e.target.value)}
                  placeholder="مثال: 2 - 5 أيام"
                />
              </div>

              {form.priceType !== 'quote' && (
                <div>
                  <label className="label">
                    {form.priceType === 'fixed'
                      ? 'السعر بالدولار (العملة الأساسية) *'
                      : 'الحد الأدنى للسعر بالدولار *'}
                  </label>
                  <input
                    className="input"
                    type="number"
                    dir="ltr"
                    min="0"
                    step="0.01"
                    value={form.priceAmount}
                    onChange={(e) => set('priceAmount', e.target.value)}
                  />
                </div>
              )}
            </div>

            {form.priceType === 'quote' ? (
              <p className="alert-info text-xs">
                <Ico name="tip" className="me-1 inline-block h-3.5 w-3.5 align-[-0.15em]" />
                لا يلزم تحديد سعر الآن. يرسل العميل متطلباته، وبعد مراجعتها تحدد السعر النهائي من
                صفحة الطلب، ثم يصبح الدفع متاحاً. يظهر للعميل «حسب الطلب».
              </p>
            ) : (
              Number(form.priceAmount) > 0 && (
                <p className="alert-ok text-sm">
                  معاينة ما يراه العميل:{' '}
                  <span className="font-black" dir="ltr">
                    {derivedPriceLabel({
                      priceType: form.priceType,
                      priceAmount: Number(form.priceAmount),
                    })}
                  </span>
                </p>
              )
            )}

            {form.priceType === 'fixed' ? (
              <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.allowOnlinePayment}
                  onChange={(e) => set('allowOnlinePayment', e.target.checked)}
                  className="h-4 w-4 accent-gold"
                />
                الدفع الإلكتروني المباشر (Stripe)
              </label>
            ) : (
              <p className="field-hint">
                لا دفع مباشر لهذا النوع — يدفع العميل بعد اعتمادك السعر النهائي من صفحة الطلب.
              </p>
            )}

            {/* Multi-quantity — only on fixed pricing, where there is a unit
                price to multiply. Off leaves every order at quantity 1. */}
            {form.priceType === 'fixed' && (
              <div className="rounded-xl border border-white/5 bg-coal/60 p-4">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                  <input
                    type="checkbox"
                    checked={form.allowQuantity}
                    onChange={(e) => set('allowQuantity', e.target.checked)}
                    className="h-4 w-4 accent-gold"
                  />
                  السماح للعميل بشراء أكثر من نسخة (كمية)
                </label>
                {form.allowQuantity && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label">أقل كمية</label>
                      <input
                        className="input-sm"
                        type="number"
                        min="1"
                        max={CART_MAX_QTY_PER_LINE}
                        step="1"
                        dir="ltr"
                        value={form.minQuantity}
                        onChange={(e) => set('minQuantity', Number(e.target.value) || 1)}
                      />
                    </div>
                    <div>
                      <label className="label">أكبر كمية</label>
                      <input
                        className="input-sm"
                        type="number"
                        min="1"
                        max={CART_MAX_QTY_PER_LINE}
                        step="1"
                        dir="ltr"
                        value={form.maxQuantity}
                        onChange={(e) => set('maxQuantity', Number(e.target.value) || 1)}
                      />
                    </div>
                    <p className="field-hint sm:col-span-2">
                      الحد الأعلى المسموح {CART_MAX_QTY_PER_LINE} لكل خدمة — السعر يُضرب في الكمية
                      تلقائياً.
                    </p>
                  </div>
                )}
              </div>
            )}

            {warning && <p className="alert-warn flex items-center gap-1.5 text-xs"><Ico name="warning" className="h-3.5 w-3.5 shrink-0" />{warning}</p>}
            {fieldError('maxQuantity') && (
              <p className="alert-error flex items-center gap-1.5 text-xs">
                <Ico name="warning" className="h-3.5 w-3.5 shrink-0" />
                {fieldError('maxQuantity')}
              </p>
            )}

            {/* Legacy free-text pricing (read-only) — never parsed */}
            {dependsOnLegacyPriceText(service) && (
              <div className="alert-warn">
                <h4 className="mb-1 text-xs font-extrabold">بيانات تسعير قديمة</h4>
                <p className="text-xs leading-relaxed">
                  النص القديم المحفوظ: <span className="font-bold">«{service.price}»</span>
                </p>
                <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                  هذا المنتج ما زال يعرض النص القديم لأنه بلا مبلغ رقمي صالح. اختر نوع التسعير وحدّد
                  المبلغ الصحيح أعلاه — لن يُستخرج أي رقم من النص تلقائياً.
                </p>
              </div>
            )}

            {/* The discount block stays visible but DISABLED off fixed pricing:
                hiding it entirely made the feature undiscoverable. */}
            <FormSection
              title="التخفيض المباشر"
              hint={
                form.priceType === 'fixed'
                  ? 'عند انتهاء فترة العرض يعود السعر الأصلي تلقائياً'
                  : 'متاح للمنتجات ذات السعر الثابت فقط — غيّر نوع التسعير أعلاه لتفعيله'
              }
            >
              <fieldset disabled={form.priceType !== 'fixed'} className="disabled:opacity-50">
                <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                  <input
                    type="checkbox"
                    checked={form.discountEnabled}
                    onChange={(e) => set('discountEnabled', e.target.checked)}
                    className="h-4 w-4 accent-gold"
                  />
                  تفعيل التخفيض على هذا المنتج
                </label>

                {form.discountEnabled && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="label">نوع التخفيض</label>
                        <select
                          className="input"
                          value={form.discountType}
                          onChange={(e) => set('discountType', e.target.value)}
                        >
                          <option value="percent">نسبة مئوية %</option>
                          <option value="price">سعر مخفّض مباشر</option>
                        </select>
                      </div>
                      {form.discountType === 'percent' ? (
                        <div>
                          <label className="label">نسبة الخصم % (1 - 99)</label>
                          <input
                            className="input"
                            type="number"
                            dir="ltr"
                            min="1"
                            max="99"
                            step="0.5"
                            value={form.discountPercent}
                            onChange={(e) => set('discountPercent', e.target.value)}
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="label">السعر المخفّض</label>
                          <input
                            className="input"
                            type="number"
                            dir="ltr"
                            min="0"
                            step="0.01"
                            value={form.discountSalePrice}
                            onChange={(e) => set('discountSalePrice', e.target.value)}
                          />
                        </div>
                      )}
                      <div>
                        <label className="label">بداية العرض (فارغ = فوراً)</label>
                        <input
                          className="input"
                          type="datetime-local"
                          dir="ltr"
                          value={form.discountStartsAt}
                          onChange={(e) => set('discountStartsAt', e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="label">نهاية العرض (فارغ = بلا نهاية)</label>
                        <input
                          className="input"
                          type="datetime-local"
                          dir="ltr"
                          value={form.discountEndsAt}
                          onChange={(e) => set('discountEndsAt', e.target.value)}
                        />
                      </div>
                    </div>

                    {preview &&
                      (preview.error ? (
                        <p className="alert-warn mt-3 flex items-center gap-1.5 text-xs"><Ico name="warning" className="h-3.5 w-3.5 shrink-0" />{preview.error}</p>
                      ) : (
                        <p className="alert-ok mt-3 text-sm">
                          معاينة:{' '}
                          <span className="line-through opacity-60" dir="ltr">
                            {preview.base}
                          </span>
                          {' ← '}
                          <span className="font-black" dir="ltr">
                            {preview.final}
                          </span>{' '}
                          (خصم {preview.percent}%)
                        </p>
                      ))}
                  </>
                )}
              </fieldset>
            </FormSection>
          </div>
        </Tabs.Panel>

        {/* ---------- مخزون وتقييم ---------- */}
        <Tabs.Panel when="stock" value={tab}>
          <div className="space-y-4">
            <FormSection
              title="تتبع المخزون"
              hint="معطّل = كمية غير محدودة (سلوك المتجر الحالي). مفعّل = الشراء يتوقف تلقائياً عند نفاد الكمية دون المساس بمفتاح «متاح للطلب»."
            >
              <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.stockEnabled}
                  onChange={(e) => set('stockEnabled', e.target.checked)}
                  className="h-4 w-4 accent-gold"
                />
                تفعيل تتبع المخزون لهذا المنتج
              </label>

              {form.stockEnabled && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label">الكمية المتوفرة</label>
                    <input
                      className="input-sm"
                      type="number"
                      min="0"
                      step="1"
                      dir="ltr"
                      value={form.stockQuantity}
                      onChange={(e) => set('stockQuantity', e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label">حد «متبقي القليل» (يظهر الرقم للعميل تحته)</label>
                    <input
                      className="input-sm"
                      type="number"
                      min="0"
                      step="1"
                      dir="ltr"
                      value={form.lowStockThreshold}
                      onChange={(e) => set('lowStockThreshold', e.target.value)}
                    />
                  </div>
                  <p className="field-hint sm:col-span-2">
                    فوق هذا الحد لا يظهر أي رقم للعميل إطلاقاً. الكمية المحجوزة بطلبات غير مدفوعة
                    يديرها النظام تلقائياً (حجز 60 دقيقة).
                  </p>
                </div>
              )}
              {stockWarning && (
                <p className="alert-warn mt-3 flex items-center gap-1.5 text-xs">
                  <Ico name="warning" className="h-3.5 w-3.5 shrink-0" />
                  {stockWarning}
                </p>
              )}
            </FormSection>

            <FormSection
              title="أرصدة العرض التسويقي"
              hint="أرقام تُضاف لما يظهر للعميل (عدّاد المبيعات ومتوسط التقييم) لتمثيل تاريخ ما قبل النظام. عرض تسويقي فقط — لا تدخل بيانات SEO المنظمة أبداً."
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="label">مبيعات أساسية (تُضاف للعدّاد)</label>
                  <input
                    className="input-sm"
                    type="number"
                    min="0"
                    step="1"
                    dir="ltr"
                    value={form.soldCountBaseline}
                    onChange={(e) => set('soldCountBaseline', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">متوسط تقييم أساسي (0 - 5)</label>
                  <input
                    className="input-sm"
                    type="number"
                    min="0"
                    max="5"
                    step="0.1"
                    dir="ltr"
                    value={form.baselineRatingAverage}
                    onChange={(e) => set('baselineRatingAverage', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">عدد تقييمات أساسي</label>
                  <input
                    className="input-sm"
                    type="number"
                    min="0"
                    step="1"
                    dir="ltr"
                    value={form.baselineRatingCount}
                    onChange={(e) => set('baselineRatingCount', e.target.value)}
                  />
                </div>
              </div>
              {(baselineWarning || fieldError('baselineRatingAverage')) && (
                <p className="alert-warn mt-3 flex items-center gap-1.5 text-xs">
                  <Ico name="warning" className="h-3.5 w-3.5 shrink-0" />
                  {fieldError('baselineRatingAverage') || baselineWarning}
                </p>
              )}
              <p className="field-hint mt-3">
                تقييمات العملاء الحقيقية تُدار من صفحة «المراجعات» بعد اعتمادها — هذه الأرقام لا
                تغيّرها ولا تُحتسب في بيانات جوجل المنظمة (JSON-LD).
              </p>
            </FormSection>
          </div>
        </Tabs.Panel>

        {/* ---------- تفاصيل ---------- */}
        <Tabs.Panel when="details" value={tab}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">المميزات (كل ميزة في سطر)</label>
              <textarea
                className="input min-h-40"
                value={form.features}
                onChange={(e) => set('features', e.target.value)}
              />
            </div>
            <div>
              <label className="label">المتطلبات (كل متطلب في سطر)</label>
              <textarea
                className="input min-h-40"
                value={form.requirements}
                onChange={(e) => set('requirements', e.target.value)}
              />
            </div>
          </div>
        </Tabs.Panel>

        {/* ---------- أسئلة الطلب ---------- */}
        <Tabs.Panel when="questions" value={tab}>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-xs text-neutral-500">
              تظهر للعميل عند الطلب — الحقول الإنجليزية أسفل كل سؤال اختيارية، وقائمة الخيارات
              الإنجليزية يجب أن تطابق عدد الخيارات العربية وإلا تُتجاهل
            </p>
            <button
              type="button"
              onClick={() => set('orderQuestions', [...form.orderQuestions, { ...EMPTY_QUESTION }])}
              className="btn-ghost"
            >
              + سؤال
            </button>
          </div>

          {form.orderQuestions.length === 0 && (
            <p className="text-xs text-neutral-500">لا توجد أسئلة — سيرسل العميل ملاحظاته فقط</p>
          )}

          {fieldError('orderQuestions') && (
            <p className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {fieldError('orderQuestions')}
            </p>
          )}

          <div className="space-y-3">
            {form.orderQuestions.map((q, i) => {
              const setQ = (key, value) =>
                set(
                  'orderQuestions',
                  form.orderQuestions.map((item, j) => (j === i ? { ...item, [key]: value } : item))
                );
              return (
                <div key={i} className="grid gap-2 rounded-lg bg-coal p-3 sm:grid-cols-12">
                  <input
                    className="input-sm sm:col-span-5"
                    placeholder="نص السؤال"
                    value={q.label}
                    onChange={(e) => setQ('label', e.target.value)}
                  />
                  <select
                    className="input-sm sm:col-span-2"
                    value={q.type}
                    onChange={(e) => setQ('type', e.target.value)}
                  >
                    {QUESTION_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <OptionChipsInput
                    className="sm:col-span-3"
                    placeholder="اكتب خيارًا واضغط Enter"
                    disabled={!questionNeedsOptions(q.type)}
                    value={q.options || []}
                    onChange={(options) => setQ('options', options)}
                  />
                  <label className="flex items-center gap-1.5 text-xs text-neutral-300 sm:col-span-1">
                    <input
                      type="checkbox"
                      checked={q.required}
                      onChange={(e) => setQ('required', e.target.checked)}
                      className="h-3.5 w-3.5 accent-gold"
                    />
                    إلزامي
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      set('orderQuestions', form.orderQuestions.filter((_, j) => j !== i))
                    }
                    className="btn-danger sm:col-span-1"
                  >
                    حذف
                  </button>
                  {/* English row — pairs with the Arabic question above it,
                      so add/remove/reorder can never desynchronise them */}
                  <input
                    className="input-sm sm:col-span-7"
                    dir="ltr"
                    placeholder="English label (اختياري)"
                    value={q.enLabel || ''}
                    onChange={(e) => setQ('enLabel', e.target.value)}
                  />
                  <OptionChipsInput
                    className="sm:col-span-5"
                    dir="ltr"
                    placeholder="English option + Enter"
                    disabled={!questionNeedsOptions(q.type)}
                    value={q.enOptions || []}
                    onChange={(enOptions) => setQ('enOptions', enOptions)}
                  />
                </div>
              );
            })}
          </div>
        </Tabs.Panel>

        {/* ---------- ديسكورد ---------- */}
        <Tabs.Panel when="discord" value={tab}>
          <div className="space-y-4">
            <div>
              <label className="label">معرّف رتبة ديسكورد (تُمنح بعد تأكيد الدفع فقط)</label>
              <input
                className="input"
                dir="ltr"
                value={form.discordRoleId}
                onChange={(e) => set('discordRoleId', e.target.value)}
                placeholder="123456789012345678"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.autoCreateTicket}
                onChange={(e) => set('autoCreateTicket', e.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              فتح تذكرة ديسكورد تلقائياً عند الطلب
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.autoGrantRoleOnPayment}
                onChange={(e) => set('autoGrantRoleOnPayment', e.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              منح الرتبة تلقائياً بعد تأكيد الدفع (Stripe)
            </label>
          </div>
        </Tabs.Panel>

        {/* ---------- SEO ---------- */}
        <Tabs.Panel when="seo" value={tab}>
          <p className="alert-info mb-4 text-[11px]">
            كل الحقول اختيارية. إذا تُركت فارغة يُولّد الموقع العنوان والوصف والصورة تلقائياً من اسم
            المنتج ووصفه وصورته.
          </p>
          <div className="space-y-4">
            <div>
              <label className="label flex items-center justify-between">
                <span>عنوان SEO</span>
                <span
                  className={`text-[11px] ${form.seoTitle.length > 60 ? 'text-amber-400' : 'text-neutral-500'}`}
                  dir="ltr"
                >
                  {form.seoTitle.length}/60
                </span>
              </label>
              <input
                className="input"
                value={form.seoTitle}
                maxLength={70}
                onChange={(e) => set('seoTitle', e.target.value)}
              />
            </div>
            <div>
              <label className="label flex items-center justify-between">
                <span>وصف SEO</span>
                <span
                  className={`text-[11px] ${form.seoDescription.length > 160 ? 'text-amber-400' : 'text-neutral-500'}`}
                  dir="ltr"
                >
                  {form.seoDescription.length}/160
                </span>
              </label>
              <textarea
                className="input min-h-20"
                value={form.seoDescription}
                maxLength={300}
                onChange={(e) => set('seoDescription', e.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">كلمات مفتاحية (مفصولة بفاصلة)</label>
                <input
                  className="input"
                  value={form.seoKeywords}
                  onChange={(e) => set('seoKeywords', e.target.value)}
                  placeholder="FiveM, سكربت, برمجة"
                />
              </div>
              <div>
                <label className="label">صورة المشاركة الاجتماعية (رابط)</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.seoImage}
                  onChange={(e) => set('seoImage', e.target.value)}
                  placeholder="https://... (فارغ = صورة المنتج)"
                />
              </div>
            </div>
          </div>
        </Tabs.Panel>

        {/* ---------- English (اختياري) ---------- */}
        <Tabs.Panel when="english" value={tab}>
          <p className="alert-info mb-4 text-[11px]">
            المحتوى الإنجليزي اختياري بالكامل — أي حقل يُترك فارغاً سيُعرض بالعربية للزوار
            الإنجليز. ترجمة أسئلة الطلب من تبويب «أسئلة الطلب» أسفل كل سؤال.
          </p>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">اسم المنتج بالإنجليزية</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.enTitle}
                  onChange={(e) => set('enTitle', e.target.value)}
                />
              </div>
              <div>
                <label className="label">مدة التسليم بالإنجليزية</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.enDeliveryTime}
                  onChange={(e) => set('enDeliveryTime', e.target.value)}
                  placeholder="e.g. 2 - 5 days"
                />
              </div>
            </div>

            <div>
              <label className="label">الوصف المختصر بالإنجليزية</label>
              <textarea
                className="input min-h-20"
                dir="ltr"
                value={form.enShortDescription}
                onChange={(e) => set('enShortDescription', e.target.value)}
              />
            </div>

            <div>
              <label className="label">الوصف الكامل بالإنجليزية</label>
              <textarea
                className="input min-h-32"
                dir="ltr"
                value={form.enFullDescription}
                onChange={(e) => set('enFullDescription', e.target.value)}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">المميزات بالإنجليزية (كل ميزة في سطر)</label>
                <textarea
                  className="input min-h-32"
                  dir="ltr"
                  value={form.enFeatures}
                  onChange={(e) => set('enFeatures', e.target.value)}
                />
              </div>
              <div>
                <label className="label">المتطلبات بالإنجليزية (كل متطلب في سطر)</label>
                <textarea
                  className="input min-h-32"
                  dir="ltr"
                  value={form.enRequirements}
                  onChange={(e) => set('enRequirements', e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">النص البديل للصورة بالإنجليزية</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.enImageAlt}
                  onChange={(e) => set('enImageAlt', e.target.value)}
                />
              </div>
              <div>
                <label className="label">نص السعر بالإنجليزية (للسعر النصي القديم فقط)</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.enPrice}
                  onChange={(e) => set('enPrice', e.target.value)}
                  placeholder="Starts from $15"
                />
              </div>
            </div>

            <FormSection title="SEO بالإنجليزية" collapsible defaultOpen={false}>
              <div className="space-y-4">
                <div>
                  <label className="label flex items-center justify-between">
                    <span>عنوان SEO بالإنجليزية</span>
                    <span
                      className={`text-[11px] ${form.enSeoTitle.length > 60 ? 'text-amber-400' : 'text-neutral-500'}`}
                      dir="ltr"
                    >
                      {form.enSeoTitle.length}/60
                    </span>
                  </label>
                  <input
                    className="input"
                    dir="ltr"
                    value={form.enSeoTitle}
                    maxLength={70}
                    onChange={(e) => set('enSeoTitle', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label flex items-center justify-between">
                    <span>وصف SEO بالإنجليزية</span>
                    <span
                      className={`text-[11px] ${form.enSeoDescription.length > 160 ? 'text-amber-400' : 'text-neutral-500'}`}
                      dir="ltr"
                    >
                      {form.enSeoDescription.length}/160
                    </span>
                  </label>
                  <textarea
                    className="input min-h-20"
                    dir="ltr"
                    value={form.enSeoDescription}
                    maxLength={300}
                    onChange={(e) => set('enSeoDescription', e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">كلمات مفتاحية بالإنجليزية (مفصولة بفاصلة)</label>
                  <input
                    className="input"
                    dir="ltr"
                    value={form.enSeoKeywords}
                    onChange={(e) => set('enSeoKeywords', e.target.value)}
                    placeholder="FiveM, script, bot"
                  />
                </div>
              </div>
            </FormSection>
          </div>
        </Tabs.Panel>
      </form>
    </Drawer>
  );
}
