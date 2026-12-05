import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import { formatMoney } from '../../utils/money';
import { SearchIcon } from '../../components/icons';

const emptyForm = {
  code: '',
  description: '',
  type: 'percent',
  value: 10,
  maxDiscountAmount: 0,
  minOrderAmount: 0,
  startsAt: '',
  endsAt: '',
  maxUses: 0,
  maxUsesPerUser: 0,
  active: true,
  appliesToAllServices: true,
  services: [],
  allowWithServiceDiscount: false,
};

// ISO date ↔ <input type="datetime-local"> value (local time, no seconds)
const toLocalInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

// Coupon lifecycle badge — mirrors the server's validity rules for display
function couponState(c) {
  const now = new Date();
  if (!c.active) return { label: 'معطّل', cls: 'bg-neutral-500/10 text-neutral-400 ring-neutral-500/30' };
  if (c.startsAt && now < new Date(c.startsAt))
    return { label: 'لم يبدأ بعد', cls: 'bg-sky-500/10 text-sky-400 ring-sky-500/30' };
  if (c.endsAt && now > new Date(c.endsAt))
    return { label: 'منتهي', cls: 'bg-red-500/10 text-red-400 ring-red-500/30' };
  if (c.maxUses > 0 && c.usedCount + (c.pendingUses || 0) >= c.maxUses)
    return { label: 'مستنفد', cls: 'bg-amber-500/10 text-amber-400 ring-amber-500/30' };
  return { label: 'فعال', cls: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30' };
}

// Coupon amounts are denominated in the store's base currency (USD) — stated
// explicitly so a future multi-currency storefront can't silently change them.
const discountLabel = (c) =>
  c.type === 'percent'
    ? `${c.value}%${c.maxDiscountAmount > 0 ? ` (بحد أقصى ${formatMoney(c.maxDiscountAmount, 'usd')})` : ''}`
    : formatMoney(c.value, 'usd');

export default function CouponsManage() {
  const [coupons, setCoupons] = useState(null);
  const [services, setServices] = useState([]);
  const [form, setForm] = useState(null); // null = closed
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');

  const load = () =>
    Promise.all([api.get('/admin/coupons'), api.get('/admin/services')])
      .then(([couponsRes, servicesRes]) => {
        setCoupons(couponsRes.data);
        setServices(servicesRes.data);
      })
      .catch(() => setError('تعذر تحميل البيانات'));

  useEffect(() => {
    load();
  }, []);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const filtered = useMemo(() => {
    if (!coupons) return [];
    const q = search.trim().toLowerCase();
    if (!q) return coupons;
    return coupons.filter(
      (c) =>
        c.code.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q)
    );
  }, [coupons, search]);

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...emptyForm });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openEdit = (coupon) => {
    setEditingId(coupon._id);
    setForm({
      code: coupon.code,
      description: coupon.description || '',
      type: coupon.type,
      value: coupon.value,
      maxDiscountAmount: coupon.maxDiscountAmount || 0,
      minOrderAmount: coupon.minOrderAmount || 0,
      startsAt: toLocalInput(coupon.startsAt),
      endsAt: toLocalInput(coupon.endsAt),
      maxUses: coupon.maxUses || 0,
      maxUsesPerUser: coupon.maxUsesPerUser || 0,
      active: !!coupon.active,
      appliesToAllServices: coupon.appliesToAllServices !== false,
      services: (coupon.services || []).map((s) => s._id || s),
      allowWithServiceDiscount: !!coupon.allowWithServiceDiscount,
    });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const toggleService = (id) =>
    set(
      'services',
      form.services.includes(id)
        ? form.services.filter((s) => s !== id)
        : [...form.services, id]
    );

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const payload = {
      ...form,
      value: Number(form.value) || 0,
      maxDiscountAmount: Number(form.maxDiscountAmount) || 0,
      minOrderAmount: Number(form.minOrderAmount) || 0,
      maxUses: Number(form.maxUses) || 0,
      maxUsesPerUser: Number(form.maxUsesPerUser) || 0,
      startsAt: fromLocalInput(form.startsAt),
      endsAt: fromLocalInput(form.endsAt),
    };
    try {
      if (editingId) {
        await api.put(`/admin/coupons/${editingId}`, payload);
      } else {
        await api.post('/admin/coupons', payload);
      }
      setForm(null);
      setEditingId(null);
      await load();
      flash(editingId ? '✔ تم تحديث الكوبون' : '✔ تمت إضافة الكوبون');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الكوبون'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (coupon) => {
    try {
      const { data } = await api.patch(`/admin/coupons/${coupon._id}/active`);
      setCoupons((list) =>
        list.map((c) => (c._id === data._id ? { ...data, pendingUses: c.pendingUses } : c))
      );
    } catch {
      setError('تعذر تحديث الكوبون');
    }
  };

  const handleDelete = async (coupon) => {
    const used = coupon.usedCount > 0 || (coupon.pendingUses || 0) > 0;
    const warning = used
      ? `الكوبون "${coupon.code}" مستخدم في طلبات سابقة.\nسيتم تعطيله وأرشفته (لن تُحذف بيانات الطلبات القديمة). متابعة؟`
      : `حذف الكوبون "${coupon.code}" نهائياً؟`;
    if (!window.confirm(warning)) return;
    try {
      const { data } = await api.delete(`/admin/coupons/${coupon._id}`);
      await load();
      flash(`✔ ${data.message}`);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حذف الكوبون'));
    }
  };

  if (!coupons) return <Loader />;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">إدارة الكوبونات</h1>
          <p className="mt-1 text-xs text-neutral-500">
            {coupons.length} كوبون · {coupons.filter((c) => couponState(c).label === 'فعال').length} فعال
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-gold px-5 py-2.5 text-sm">
          + كوبون جديد
        </button>
      </div>

      {notice && (
        <p className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-400">
          {notice}
        </p>
      )}
      {error && !form && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
          {error}
        </p>
      )}

      {/* Create / edit form */}
      {form && (
        <form onSubmit={handleSave} className="card mb-8 space-y-4 !border-gold/20">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-white">
              {editingId ? `تعديل: ${form.code}` : 'كوبون جديد'}
            </h2>
            <button type="button" onClick={() => setForm(null)} className="text-sm text-neutral-500 hover:text-white">
              ✕ إغلاق
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">الكود * (يُخزن بأحرف كبيرة)</label>
              <input
                className="input font-black tracking-wider"
                dir="ltr"
                value={form.code}
                onChange={(e) => set('code', e.target.value.toUpperCase())}
                placeholder="SUMMER25"
                required
              />
            </div>
            <div>
              <label className="label">وصف داخلي (اختياري)</label>
              <input
                className="input"
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder="عرض الصيف — حملة ديسكورد"
              />
            </div>
            <div>
              <label className="label">نوع الخصم *</label>
              <select className="input" value={form.type} onChange={(e) => set('type', e.target.value)}>
                <option value="percent">نسبة مئوية %</option>
                <option value="amount">مبلغ ثابت (بعملة المتجر)</option>
              </select>
            </div>
            <div>
              <label className="label">
                {form.type === 'percent' ? 'النسبة % (1 - 100)' : 'المبلغ بالدولار'}
              </label>
              <input
                className="input"
                type="number"
                min="0.01"
                max={form.type === 'percent' ? 100 : undefined}
                step="0.01"
                value={form.value}
                onChange={(e) => set('value', e.target.value)}
                required
              />
            </div>
            {form.type === 'percent' && (
              <div>
                <label className="label">حد أقصى لقيمة الخصم بالدولار (0 = بلا حد)</label>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.maxDiscountAmount}
                  onChange={(e) => set('maxDiscountAmount', e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="label">حد أدنى لقيمة الطلب بالدولار (0 = بلا حد)</label>
              <input
                className="input"
                type="number"
                min="0"
                step="0.01"
                value={form.minOrderAmount}
                onChange={(e) => set('minOrderAmount', e.target.value)}
              />
            </div>
            <div>
              <label className="label">بداية الصلاحية (فارغ = فوراً)</label>
              <input
                className="input"
                type="datetime-local"
                dir="ltr"
                value={form.startsAt}
                onChange={(e) => set('startsAt', e.target.value)}
              />
            </div>
            <div>
              <label className="label">نهاية الصلاحية (فارغ = بلا نهاية)</label>
              <input
                className="input"
                type="datetime-local"
                dir="ltr"
                value={form.endsAt}
                onChange={(e) => set('endsAt', e.target.value)}
              />
            </div>
            <div>
              <label className="label">إجمالي مرات الاستخدام (0 = بلا حد)</label>
              <input
                className="input"
                type="number"
                min="0"
                step="1"
                value={form.maxUses}
                onChange={(e) => set('maxUses', e.target.value)}
              />
            </div>
            <div>
              <label className="label">مرات الاستخدام لكل مستخدم (0 = بلا حد)</label>
              <input
                className="input"
                type="number"
                min="0"
                step="1"
                value={form.maxUsesPerUser}
                onChange={(e) => set('maxUsesPerUser', e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-white/10 p-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => set('active', e.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              الكوبون فعال
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.allowWithServiceDiscount}
                onChange={(e) => set('allowWithServiceDiscount', e.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              السماح بجمعه مع التخفيض المباشر على الخدمة
              <span className="text-xs text-neutral-500">
                (الافتراضي: لا يُجمع — يُطبق الخصم الأفضل للعميل تلقائياً)
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input
                type="checkbox"
                checked={form.appliesToAllServices}
                onChange={(e) => set('appliesToAllServices', e.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              يسري على جميع الخدمات
            </label>
            {!form.appliesToAllServices && (
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg bg-coal p-3">
                {services.length === 0 && (
                  <p className="text-xs text-neutral-500">لا توجد خدمات</p>
                )}
                {services.map((s) => (
                  <label key={s._id} className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
                    <input
                      type="checkbox"
                      checked={form.services.includes(s._id)}
                      onChange={() => toggleService(s._id)}
                      className="h-3.5 w-3.5 accent-gold"
                    />
                    {s.title}
                  </label>
                ))}
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">{error}</p>
          )}
          <div className="flex gap-3">
            <button type="submit" disabled={saving} className="btn-gold px-6 py-2.5 text-sm">
              {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة الكوبون'}
            </button>
            <button type="button" onClick={() => setForm(null)} className="btn-outline px-6 py-2.5 text-sm">
              إلغاء
            </button>
          </div>
        </form>
      )}

      {/* Search */}
      <div className="relative mb-5 max-w-sm">
        <input
          className="input !py-2.5 ps-10 text-sm"
          placeholder="ابحث بالكود أو الوصف..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SearchIcon className="absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
      </div>

      {/* List */}
      {coupons.length === 0 ? (
        <EmptyState icon="🎟" title="لا توجد كوبونات بعد" description="أضف أول كوبون من الزر بالأعلى" />
      ) : filtered.length === 0 ? (
        <EmptyState icon="🔍" title="لا توجد نتائج مطابقة" description="جرّب تغيير البحث" />
      ) : (
        <div className="space-y-3">
          {filtered.map((coupon) => {
            const state = couponState(coupon);
            return (
              <div key={coupon._id} className="card flex flex-wrap items-center gap-4 !p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-black tracking-wider text-white" dir="ltr">🎟 {coupon.code}</h3>
                    <span className={`badge ring-1 ${state.cls}`}>{state.label}</span>
                    {coupon.allowWithServiceDiscount && (
                      <span className="badge bg-sky-500/10 text-sky-400 ring-1 ring-sky-500/30">قابل للجمع</span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-neutral-500">
                    خصم {discountLabel(coupon)}
                    {coupon.minOrderAmount > 0 && ` · حد أدنى ${formatMoney(coupon.minOrderAmount, 'usd')}`}
                    {' · '}
                    {coupon.appliesToAllServices
                      ? 'جميع الخدمات'
                      : `${coupon.services?.length || 0} خدمة محددة`}
                    {coupon.endsAt &&
                      ` · ينتهي ${new Date(coupon.endsAt).toLocaleDateString('ar-EG')}`}
                    {coupon.description && ` · ${coupon.description}`}
                  </p>
                  <p className="mt-1 text-xs font-bold text-neutral-400">
                    الاستخدامات المؤكدة: <span className="text-gold">{coupon.usedCount}</span>
                    {coupon.maxUses > 0 && ` / ${coupon.maxUses}`}
                    {(coupon.pendingUses || 0) > 0 && (
                      <span className="ms-2 text-amber-400">
                        (+{coupon.pendingUses} بانتظار الدفع)
                      </span>
                    )}
                    {coupon.maxUsesPerUser > 0 && (
                      <span className="ms-2 text-neutral-500">
                        · {coupon.maxUsesPerUser} لكل مستخدم
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => toggleActive(coupon)}
                    className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                  >
                    {coupon.active ? 'تعطيل' : 'تفعيل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(coupon)}
                    className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(coupon)}
                    className="rounded-lg border border-red-500/30 px-3 py-1.5 text-red-400 hover:bg-red-500/10"
                  >
                    حذف
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
