import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import AdImageField from '../../components/admin/AdImageField';
import PromoBanner from '../../components/home/PromoBanner';
import RailAdCard from '../../components/home/RailAdCard';
import { SpotlightCard } from '../../components/home/WorldsSection';
import {
  AdPicture,
  adBgClass,
  isImageOnly,
  normalizePlacement,
  placementSpec,
  resolveContentMode,
} from '../../components/home/adUtils';

// `short` renders inside the placement-picker cards; `hint` is the fuller
// per-placement explanation shown under the picker and above each group;
// `where` is the "أين يظهر" column of the size-guide table.
const PLACEMENTS = [
  {
    key: 'hero_main',
    icon: '🎬',
    label: 'السلايدر الرئيسي (Hero)',
    short: 'البانر العريض أعلى الصفحة — الإعلان الأساسي',
    where: 'أعلى الصفحة الرئيسية — سلايدر عريض في منتصف عمود المحتوى',
    hint: 'أعلى الصفحة — بانر عريض بارتفاع ~400 بكسل في منتصف الصفحة. مقاس مقترح: 1920×600. عند وجود إعلانات جانبية يضيق العرض الظاهر على الشاشات العريضة — أبقِ العناصر المهمة قرب منتصف الصورة.',
  },
  {
    key: 'right_rail',
    icon: '🟨',
    label: 'العمود الإعلاني الأيمن',
    short: 'عمود عمودي يمين الصفحة كاملة — يدعم عدة إعلانات مكدّسة',
    where: 'يمين محتوى الصفحة الرئيسية كاملاً — على الشاشات من 1280px فأعرض',
    hint: 'عمود إعلانات عمودي يمين محتوى الصفحة الرئيسية كاملاً (يبدأ من أعلى السلايدر ويستمر بجانب الأقسام). كل الإعلانات النشطة تُعرض مكدّسة بترتيبها هنا، وكل صورة تُعرض كاملة بنسبتها الأصلية دون قص. يظهر على الشاشات من 1280px فأعرض ويختفي تماماً تحتها. مقاس مقترح: 360×800 · JPG / PNG / WebP · حتى 5MB',
  },
  {
    key: 'left_rail',
    icon: '🟧',
    label: 'العمود الإعلاني الأيسر',
    short: 'عمود عمودي يسار الصفحة كاملة — يدعم عدة إعلانات مكدّسة',
    where: 'يسار محتوى الصفحة الرئيسية كاملاً — على الشاشات من 1280px فأعرض',
    hint: 'عمود إعلانات عمودي يسار محتوى الصفحة الرئيسية كاملاً (يبدأ من أعلى السلايدر ويستمر بجانب الأقسام). كل الإعلانات النشطة تُعرض مكدّسة بترتيبها هنا، وكل صورة تُعرض كاملة بنسبتها الأصلية دون قص. يظهر على الشاشات من 1280px فأعرض ويختفي تماماً تحتها. مقاس مقترح: 360×800 · JPG / PNG / WebP · حتى 5MB',
  },
  {
    key: 'top_ticker',
    icon: '📣',
    label: 'الشريط العلوي المتحرك',
    short: 'رسائل نصية قصيرة تتحرك فوق الهيدر — بدون صور',
    where: 'شريط متحرك أعلى الموقع فوق شريط التنقل — نص فقط',
    hint: 'رسائل قصيرة تتحرك أفقياً أعلى الموقع فوق الهيدر — بدون صور',
  },
  {
    key: 'mid_page',
    icon: '🖼',
    label: 'بانر منتصف الصفحة',
    short: 'بانرات عريضة بين أقسام الصفحة الرئيسية',
    where: 'بانرات عريضة تتوزع بين أقسام الصفحة الرئيسية',
    hint: 'بانرات عريضة تتوزع بين أقسام الصفحة الرئيسية بترتيبها هنا. مقاس مقترح: 1600×380',
  },
  {
    key: 'category_spotlight',
    icon: '✨',
    label: 'بطاقات «اختر عالمك»',
    short: 'بطاقات كبيرة في قسم اختر عالمك (إعلانان فأكثر)',
    where: 'بطاقات قسم «اختر عالمك» في منتصف الصفحة الرئيسية',
    hint: 'بطاقات كبيرة في قسم اختر عالمك (تحتاج إعلانين فأكثر، وإلا تُعرض بطاقات التصنيفات تلقائياً). مقاس مقترح: 800×550',
  },
];

const BACKGROUNDS = [
  { key: '', label: 'افتراضي (داكن)' },
  { key: 'night', label: 'أسود عميق' },
  { key: 'gold', label: 'ذهبي' },
  { key: 'royal', label: 'بنفسجي ملكي' },
  { key: 'emerald', label: 'زمردي' },
  { key: 'crimson', label: 'قرمزي' },
];

const CONTENT_MODES = [
  {
    key: 'image_only',
    label: '🖼 صورة فقط',
    hint: 'الصورة المرفوعة هي الإعلان كاملاً — لا يُعرض فوقها أي عنوان أو وصف أو شارة أو زر ولا تظليل. الصورة كاملة تصبح قابلة للنقر عند تحديد رابط.',
  },
  {
    key: 'image_with_overlay',
    label: '✍️ صورة مع نص فوقها',
    hint: 'يُعرض فوق الصورة/الخلفية فقط ما تكتبه أنت — الحقول الفارغة تبقى فارغة بلا أي نص افتراضي.',
  },
];

const emptyForm = {
  title: '',
  subtitle: '',
  badge: '',
  buttonText: '',
  buttonLink: '',
  placement: 'hero_main',
  background: '',
  contentMode: 'image_only',
  isActive: true,
  startLocal: '',
  endLocal: '',
  imageAlt: '',
};

// ISO (UTC, from the API) → datetime-local input value (admin's LOCAL time)
function isoToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

// datetime-local input value → Date (null when empty/invalid). The value is
// timezone-less, so the Date is built in the admin's LOCAL timezone; the API
// stores UTC.
function parseLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d) ? null : d;
}

const scheduleLabel = (d) =>
  d.toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });

function localTimezoneLabel() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const hh = Math.floor(abs / 60);
  const mm = abs % 60;
  return `${tz} (UTC${sign}${hh}${mm ? `:${String(mm).padStart(2, '0')}` : ''})`;
}

function adStatus(ad) {
  if (!ad.isActive) return { label: 'موقوف', cls: 'bg-neutral-500/10 text-neutral-400 ring-neutral-500/30' };
  const now = new Date();
  if (ad.startAt && new Date(ad.startAt) > now)
    return { label: 'مجدول', cls: 'bg-sky-500/10 text-sky-400 ring-sky-500/30' };
  if (ad.endAt && new Date(ad.endAt) < now)
    return { label: 'منتهي', cls: 'bg-red-500/10 text-red-400 ring-red-500/30' };
  return { label: 'نشط', cls: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30' };
}

const formatSize = ({ width, height }) => `${width} × ${height} px`;

function SizeBdi({ size }) {
  if (!size) return null;
  return <bdi dir="ltr">{formatSize(size)}</bdi>;
}

/* Image-size guide: one row per placement, sizes read from the same
   AD_PLACEMENT_SPECS the storefront containers were measured into — the
   table can never drift from what the upload fields recommend. */
function SizeGuideTable() {
  const TH = 'whitespace-nowrap px-4 py-2.5 text-start text-[11px] font-extrabold text-neutral-400';
  const TD = 'px-4 py-2.5 align-top text-[11px] leading-relaxed text-neutral-300';
  return (
    <div className="card mb-8 overflow-hidden !p-0">
      <div className="border-b border-white/5 px-5 py-4">
        <h2 className="font-extrabold text-white">📐 دليل مقاسات صور الإعلانات</h2>
        <p className="mt-1 text-xs leading-relaxed text-neutral-500">
          المقاسات محسوبة من حاويات واجهة المتجر الفعلية — التزم بها لتظهر إعلاناتك بلا قص
          ولا فراغات. الرفع إلى S3 بصيغة JPG أو PNG أو WebP وبحد أقصى 5MB للصورة.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-start">
          <thead>
            <tr className="border-b border-white/5 bg-night/40">
              <th className={TH}>المكان</th>
              <th className={TH}>أين يظهر</th>
              <th className={TH}>مقاس الكمبيوتر</th>
              <th className={TH}>مقاس الموبايل</th>
              <th className={TH}>النسبة</th>
              <th className={TH}>الحد الأقصى</th>
              <th className={TH}>الصيغة</th>
            </tr>
          </thead>
          <tbody>
            {PLACEMENTS.map((p) => {
              const spec = placementSpec(p.key);
              const textOnly = spec?.textOnly;
              return (
                <tr key={p.key} className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]">
                  <td className={`${TD} whitespace-nowrap font-bold text-white`}>
                    {p.icon} {p.label}
                  </td>
                  <td className={`${TD} min-w-[180px] text-neutral-400`}>{p.where}</td>
                  {textOnly ? (
                    <td className={`${TD} text-neutral-500`} colSpan={5}>
                      نص فقط — هذا المكان لا يستخدم صوراً إطلاقاً
                    </td>
                  ) : (
                    <>
                      <td className={`${TD} whitespace-nowrap`}>
                        <SizeBdi size={spec.desktop} />
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        {spec.mobileHidden ? (
                          <span className="text-neutral-500">مخفي على الموبايل</span>
                        ) : (
                          <SizeBdi size={spec.mobile} />
                        )}
                      </td>
                      <td className={TD}>
                        <bdi>{spec.ratioLabel}</bdi>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <bdi dir="ltr">5MB</bdi>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <bdi dir="ltr">JPG / PNG / WebP</bdi>
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PlacementHint({ placementKey }) {
  const spec = placementSpec(placementKey);
  if (!spec) return null;
  if (spec.textOnly) {
    return <>رسائل قصيرة تتحرك أفقياً أعلى الموقع — بدون صور.</>;
  }
  if (spec.mobileHidden) {
    return (
      <>
        عمود إعلاني عمودي بجانب محتوى الصفحة كاملاً — يظهر على الشاشات من{' '}
        <bdi dir="ltr">1280px</bdi> فأعرض ومخفي تماماً تحتها (لذلك لا يحتاج صورة موبايل).
        كل الإعلانات النشطة تُعرض مكدّسة عمودياً بترتيبها، وكل صورة تُعرض كاملة بنسبتها
        الأصلية دون أي قص أو تمديد. المقاس المقترح: <SizeBdi size={spec.desktop} /> (بورتريه
        عمودي).
      </>
    );
  }
  return (
    <>
      مقاس Desktop المقترح: <SizeBdi size={spec.desktop} />
      {spec.mobile && (
        <>
          {' '}
          · مقاس Mobile المقترح: <SizeBdi size={spec.mobile} />
        </>
      )}
    </>
  );
}

function UploadHint({ placementKey, variant }) {
  const spec = placementSpec(placementKey);
  const slot = spec?.[variant];
  if (!slot) return null;
  return (
    <>
      مقترح: <SizeBdi size={slot} />
      {slot.note && <> — {slot.note}</>}
      {variant === 'desktop' && spec.wideDesktop && (
        <>
          {' '}
          · للشاشات الأعرض من <bdi dir="ltr">2200px</bdi>: <SizeBdi size={spec.wideDesktop} />
        </>
      )}
    </>
  );
}

function ImagePlacementPreview({ ad, spec }) {
  const imageOnly = isImageOnly(ad);
  const hasImage = Boolean(ad.desktopImage || ad.mobileImage);
  return (
    <div
      className={`relative max-w-3xl overflow-hidden rounded-3xl border border-white/5 ${adBgClass(
        ad.background
      )}`}
      style={{ aspectRatio: spec?.aspectRatio }}
    >
      <div className="absolute inset-0">
        <AdPicture ad={ad} className="transition duration-700" />
      </div>
      {!imageOnly && hasImage && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-night/85 via-night/35 to-transparent" />
      )}
      {!imageOnly && (
        <div className="absolute inset-0 flex items-center px-6 sm:px-10">
          <div className="max-w-lg">
            {ad.badge && (
              <span className="mb-2 inline-flex rounded-full border border-gold/30 bg-night/60 px-3 py-1 text-xs font-black text-gold">
                {ad.badge}
              </span>
            )}
            {ad.title && <h3 className="text-xl font-black text-white sm:text-3xl">{ad.title}</h3>}
            {ad.subtitle && <p className="mt-2 hidden text-sm text-neutral-300 sm:block">{ad.subtitle}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export default function HomepageAdsManage() {
  const [ads, setAds] = useState(null);
  const [form, setForm] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [pendingDesktop, setPendingDesktop] = useState(null);
  const [pendingMobile, setPendingMobile] = useState(null);
  const [previewId, setPreviewId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    api
      .get('/admin/homepage-ads')
      .then(({ data }) => setAds(data))
      .catch(() => setError('تعذر تحميل الإعلانات'));

  useEffect(() => {
    load();
  }, []);

  // Legacy placements (hero/between_sections/sidebar) group under their
  // canonical slot; saving such an ad rewrites it with the new value.
  const grouped = useMemo(() => {
    const map = {};
    for (const p of PLACEMENTS) map[p.key] = [];
    for (const ad of ads || []) {
      const key = normalizePlacement(ad.placement);
      (map[key] || (map[key] = [])).push(ad);
    }
    return map;
  }, [ads]);

  const editingAd = editingId ? (ads || []).find((a) => a._id === editingId) : null;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const currentPlacementSpec = form ? placementSpec(form.placement) : null;
  const setPlacement = (value) => {
    setForm((f) => ({ ...f, placement: value }));
    if (!placementSpec(value)?.mobile) setPendingMobile(null);
  };

  const openCreate = () => {
    setEditingId(null);
    setPendingDesktop(null);
    setPendingMobile(null);
    setForm({ ...emptyForm });
    setError('');
  };

  const openEdit = (ad) => {
    setEditingId(ad._id);
    setPendingDesktop(null);
    setPendingMobile(null);
    setForm({
      title: ad.title,
      subtitle: ad.subtitle || '',
      badge: ad.badge || '',
      buttonText: ad.buttonText || '',
      buttonLink: ad.buttonLink || '',
      placement: normalizePlacement(ad.placement),
      background: ad.background || '',
      // Legacy ads (no stored mode) resolve like the storefront renders them,
      // so the form shows the truth; saving persists the explicit value
      contentMode: resolveContentMode(ad),
      isActive: ad.isActive,
      startLocal: isoToLocalInput(ad.startAt),
      endLocal: isoToLocalInput(ad.endAt),
      imageAlt: ad.imageAlt || '',
    });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const uploadPending = async (adId) => {
    const variants = [['desktop', pendingDesktop]];
    if (placementSpec(form?.placement)?.mobile) variants.push(['mobile', pendingMobile]);
    for (const [variant, file] of variants) {
      if (!file) continue;
      const fd = new FormData();
      fd.append('image', file);
      await api.post(`/admin/homepage-ads/${adId}/image/${variant}`, fd);
    }
  };

  // Schedule composed from the datetime-local inputs (admin's LOCAL time —
  // stored as UTC). Empty start = active immediately; empty end = no expiry.
  const startAtDate = form ? parseLocalInput(form.startLocal) : null;
  const endAtDate = form ? parseLocalInput(form.endLocal) : null;
  const scheduleErrors = [];
  if (startAtDate && endAtDate && endAtDate <= startAtDate) {
    scheduleErrors.push('نهاية العرض يجب أن تكون بعد بدايته');
  }

  const handleSave = async (e) => {
    e.preventDefault();
    if (scheduleErrors.length) {
      setError(scheduleErrors[0]);
      return;
    }
    setSaving(true);
    setError('');
    const { startLocal, endLocal, ...fields } = form;
    const payload = {
      ...fields,
      startAt: startAtDate ? startAtDate.toISOString() : '',
      endAt: endAtDate ? endAtDate.toISOString() : '',
    };
    try {
      if (editingId) {
        await api.put(`/admin/homepage-ads/${editingId}`, payload);
      } else {
        const { data } = await api.post('/admin/homepage-ads', payload);
        try {
          await uploadPending(data._id);
        } catch (err) {
          setError(
            apiErrorMessage(err, 'تم حفظ الإعلان لكن تعذر رفع الصورة — ارفعها من زر التعديل')
          );
        }
      }
      setForm(null);
      setEditingId(null);
      setPendingDesktop(null);
      setPendingMobile(null);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الإعلان'));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (ad) => {
    try {
      await api.patch(`/admin/homepage-ads/${ad._id}/active`, { isActive: !ad.isActive });
      load();
    } catch {
      setError('تعذر تحديث حالة الإعلان');
    }
  };

  const handleDelete = async (ad) => {
    if (!window.confirm(`حذف الإعلان "${ad.title}" نهائياً؟ تُحذف صوره من S3 إن لم تكن مستخدمة في مكان آخر.`)) return;
    try {
      await api.delete(`/admin/homepage-ads/${ad._id}`);
      load();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حذف الإعلان'));
    }
  };

  // Swap with the neighbor inside the same placement, then persist indexes
  const move = async (placement, index, dir) => {
    const list = [...grouped[placement]];
    const target = index + dir;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    try {
      const { data } = await api.patch('/admin/homepage-ads/reorder', {
        ids: list.map((a) => a._id),
      });
      setAds(data);
    } catch {
      setError('تعذر إعادة الترتيب');
    }
  };

  // AdImageField edit-mode callback: the API returns the updated ad document
  const onAdUpdated = (updated) =>
    setAds((prev) => (prev || []).map((a) => (a._id === updated._id ? updated : a)));

  if (!ads) return <Loader />;

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">إعلانات الصفحة الرئيسية</h1>
          <p className="mt-1 text-xs text-neutral-500">
            الشريط العلوي · السلايدر · البانرات — كلها تُدار من هنا وتُرفع صورها إلى S3
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-gold px-5 py-2.5 text-sm">
          + إعلان جديد
        </button>
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
          {error}
        </p>
      )}

      <SizeGuideTable />

      {form && (
        <form onSubmit={handleSave} className="card mb-8 space-y-4 !border-gold/20">
          <h2 className="text-lg font-extrabold text-white">
            {editingId ? 'تعديل الإعلان' : 'إعلان جديد'}
          </h2>

          <div>
            <label className="label">العنوان *</label>
            <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} />
            {form.contentMode === 'image_only' && form.placement !== 'top_ticker' && (
              <p className="mt-1 text-[10px] text-neutral-500">
                في وضع «صورة فقط» لا يظهر العنوان على الصورة — يُستخدم كاسم داخلي ونص بديل للصورة
              </p>
            )}
          </div>

          {/* Placement picker — visual cards instead of a bare dropdown */}
          <div>
            <label className="label">مكان الظهور *</label>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {PLACEMENTS.map((p) => {
                const selected = form.placement === p.key;
                return (
                  <label
                    key={p.key}
                    className={`flex cursor-pointer flex-col gap-1 rounded-xl border px-3.5 py-3 transition ${
                      selected
                        ? 'border-gold/50 bg-gold/5'
                        : 'border-white/10 bg-night/40 hover:border-white/25'
                    }`}
                  >
                    <input
                      type="radio"
                      name="placement"
                      value={p.key}
                      checked={selected}
                      onChange={() => setPlacement(p.key)}
                      className="sr-only"
                    />
                    <span className="flex items-center gap-2 text-sm font-bold text-white">
                      <span aria-hidden>{p.icon}</span>
                      {p.label}
                      {selected && <span className="ms-auto text-gold">✓</span>}
                    </span>
                    <span className="text-[10px] leading-relaxed text-neutral-500">{p.short}</span>
                  </label>
                );
              })}
            </div>
            <p className="mt-2 rounded-lg border border-white/5 bg-coal px-3 py-2 text-[11px] leading-relaxed text-neutral-400">
              <PlacementHint placementKey={form.placement} />
            </p>
          </div>

          {/* Content mode — the ticker is text-only, so the choice is hidden there */}
          {form.placement !== 'top_ticker' && (
            <div>
              <label className="label">محتوى الإعلان</label>
              <div className="grid gap-3 sm:grid-cols-2">
                {CONTENT_MODES.map((mode) => (
                  <label
                    key={mode.key}
                    className={`flex cursor-pointer flex-col gap-1 rounded-xl border px-4 py-3 transition ${
                      form.contentMode === mode.key
                        ? 'border-gold/50 bg-gold/5'
                        : 'border-white/10 bg-night/40 hover:border-white/25'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-sm font-bold text-white">
                      <input
                        type="radio"
                        name="contentMode"
                        value={mode.key}
                        checked={form.contentMode === mode.key}
                        onChange={() => set('contentMode', mode.key)}
                        className="h-4 w-4 accent-gold"
                      />
                      {mode.label}
                    </span>
                    <span className="text-[11px] leading-relaxed text-neutral-500">{mode.hint}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {(form.contentMode === 'image_with_overlay' || form.placement === 'top_ticker') && (
            <>
              <div>
                <label className="label">الوصف / السطر الثانوي</label>
                <input className="input" value={form.subtitle} onChange={(e) => set('subtitle', e.target.value)} maxLength={500} />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Badge (شارة قصيرة)</label>
                  <input className="input" value={form.badge} onChange={(e) => set('badge', e.target.value)} placeholder="عرض محدود" maxLength={60} />
                </div>
                <div>
                  <label className="label">نص الزر</label>
                  <input className="input" value={form.buttonText} onChange={(e) => set('buttonText', e.target.value)} placeholder="اطلب الآن" maxLength={60} />
                </div>
              </div>
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">
                {form.contentMode === 'image_only' && form.placement !== 'top_ticker'
                  ? 'رابط الإعلان (عند النقر على الصورة)'
                  : 'رابط الزر'}
              </label>
              <input className="input" dir="ltr" value={form.buttonLink} onChange={(e) => set('buttonLink', e.target.value)} placeholder="/services?category=steam" />
              <p className="mt-1 text-[10px] text-neutral-500">
                مسار داخلي يبدأ بـ / أو رابط https فقط — بدون رابط تُعرض الصورة كصورة عادية غير قابلة للنقر
              </p>
            </div>
            <div>
              <label className="label">الخلفية (خلف الصورة)</label>
              <select className="input" value={form.background} onChange={(e) => set('background', e.target.value)}>
                {BACKGROUNDS.map((b) => (
                  <option key={b.key} value={b.key}>{b.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Schedule — the admin picks LOCAL date+time; the API stores UTC */}
          <div className="rounded-xl border border-white/5 bg-night/40 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">جدولة الظهور (اختياري)</h3>
              <span className="text-[11px] text-neutral-500" dir="ltr">
                🕓 {localTimezoneLabel()}
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">بداية العرض (تاريخ + وقت)</label>
                <div className="flex gap-2">
                  <input
                    className="input"
                    type="datetime-local"
                    dir="ltr"
                    value={form.startLocal}
                    onChange={(e) => set('startLocal', e.target.value)}
                    aria-label="تاريخ ووقت البداية"
                  />
                  {form.startLocal && (
                    <button
                      type="button"
                      onClick={() => set('startLocal', '')}
                      className="shrink-0 rounded-xl border border-white/10 px-3 text-xs font-bold text-neutral-400 transition hover:border-red-500/40 hover:text-red-400"
                    >
                      مسح
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[10px] text-neutral-500">فارغ = يظهر فوراً</p>
              </div>
              <div>
                <label className="label">نهاية العرض (تاريخ + وقت)</label>
                <div className="flex gap-2">
                  <input
                    className="input"
                    type="datetime-local"
                    dir="ltr"
                    value={form.endLocal}
                    min={form.startLocal || undefined}
                    onChange={(e) => set('endLocal', e.target.value)}
                    aria-label="تاريخ ووقت النهاية"
                  />
                  {form.endLocal && (
                    <button
                      type="button"
                      onClick={() => set('endLocal', '')}
                      className="shrink-0 rounded-xl border border-white/10 px-3 text-xs font-bold text-neutral-400 transition hover:border-red-500/40 hover:text-red-400"
                    >
                      مسح
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[10px] text-neutral-500">فارغ = لا ينتهي تلقائياً</p>
              </div>
            </div>
            <p className="mt-3 rounded-lg border border-white/5 bg-coal px-3 py-2 text-xs text-neutral-300">
              {startAtDate || endAtDate ? (
                <>
                  {startAtDate ? (
                    <>يبدأ: <span className="font-bold text-white">{scheduleLabel(startAtDate)}</span></>
                  ) : (
                    'يبدأ فوراً'
                  )}
                  {' · '}
                  {endAtDate ? (
                    <>ينتهي: <span className="font-bold text-white">{scheduleLabel(endAtDate)}</span></>
                  ) : (
                    'بلا نهاية محددة'
                  )}
                  <span className="ms-2 text-neutral-500">(بتوقيتك المحلي — يُحفظ عالمياً بصيغة UTC)</span>
                </>
              ) : (
                'بدون جدولة — الإعلان يظهر دائماً ما دام مفعّلاً'
              )}
            </p>
            {scheduleErrors.map((msg) => (
              <p key={msg} className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                {msg}
              </p>
            ))}
          </div>

          {form.placement !== 'top_ticker' && (
            <div className={`grid gap-4 ${currentPlacementSpec?.mobile ? 'sm:grid-cols-2' : ''}`}>
              <AdImageField
                ad={editingAd}
                variant="desktop"
                label="صورة الكمبيوتر (Desktop)"
                hint={<UploadHint placementKey={form.placement} variant="desktop" />}
                sizeSpec={currentPlacementSpec?.desktop}
                api={api}
                onUploaded={onAdUpdated}
                onPendingFile={setPendingDesktop}
              />
              {currentPlacementSpec?.mobile ? (
              <AdImageField
                ad={editingAd}
                variant="mobile"
                label="صورة الموبايل (اختيارية)"
                hint={<UploadHint placementKey={form.placement} variant="mobile" />}
                sizeSpec={currentPlacementSpec.mobile}
                api={api}
                onUploaded={onAdUpdated}
                onPendingFile={setPendingMobile}
              />
              ) : (
                <p className="rounded-xl border border-white/10 bg-coal/60 p-3.5 text-xs leading-relaxed text-neutral-500">
                  هذا المكان مخفي على الموبايل، لذلك لا توجد حاوية Mobile فعلية ولا حاجة لرفع صورة موبايل له.
                </p>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">النص البديل للصور (Alt)</label>
              <input className="input" value={form.imageAlt} onChange={(e) => set('imageAlt', e.target.value)} maxLength={200} />
            </div>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-3 text-sm text-neutral-300">
              <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} className="h-4 w-4 accent-gold" />
              الإعلان مفعّل
            </label>
          </div>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={saving || scheduleErrors.length > 0}
              className="btn-gold px-6 py-2.5 text-sm"
            >
              {saving ? 'جارٍ الحفظ...' : 'حفظ'}
            </button>
            <button
              type="button"
              onClick={() => {
                setForm(null);
                setEditingId(null);
                setPendingDesktop(null);
                setPendingMobile(null);
              }}
              className="btn-outline px-6 py-2.5 text-sm"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {(ads || []).length === 0 && !form ? (
        <EmptyState
          icon="📣"
          title="لا توجد إعلانات بعد"
          description="أضف أول إعلان ليظهر في السلايدر أو الشريط العلوي أو بين أقسام الصفحة الرئيسية."
          action={
            <button type="button" onClick={openCreate} className="btn-gold px-5 py-2 text-sm">
              + إعلان جديد
            </button>
          }
        />
      ) : (
        PLACEMENTS.map((placement) => {
          const list = grouped[placement.key] || [];
          if (!list.length) return null;
          return (
            <section key={placement.key} className="mb-8">
              <div className="mb-3">
                <h2 className="font-extrabold text-white">
                  {placement.icon} {placement.label}
                </h2>
                <p className="text-[11px] leading-relaxed text-neutral-500">
                  <PlacementHint placementKey={placement.key} />
                </p>
              </div>
              <div className="space-y-3">
                {list.map((ad, index) => {
                  const status = adStatus(ad);
                  return (
                    <div key={ad._id} className="card !p-4">
                      <div className="flex flex-wrap items-center gap-4">
                        {/* Reorder */}
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => move(placement.key, index, -1)}
                            disabled={index === 0}
                            aria-label="تقديم"
                            className="rounded border border-white/10 px-1.5 text-xs text-neutral-400 transition hover:border-gold/40 hover:text-gold disabled:opacity-20"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            onClick={() => move(placement.key, index, 1)}
                            disabled={index === list.length - 1}
                            aria-label="تأخير"
                            className="rounded border border-white/10 px-1.5 text-xs text-neutral-400 transition hover:border-gold/40 hover:text-gold disabled:opacity-20"
                          >
                            ▼
                          </button>
                        </div>

                        {/* Thumb */}
                        <div className="h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-night">
                          {ad.desktopImage || ad.mobileImage ? (
                            <img src={ad.desktopImage || ad.mobileImage} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-gold/40">✦</div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate font-bold text-white">{ad.title}</h3>
                            <span className={`badge ring-1 ${status.cls}`}>{status.label}</span>
                            {ad.badge && <span className="badge bg-gold/10 text-gold ring-1 ring-gold/30">{ad.badge}</span>}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-neutral-500">
                            {resolveContentMode(ad) === 'image_only' ? '🖼 صورة فقط' : ad.subtitle || '—'}
                            {ad.startAt && ` · من ${scheduleLabel(new Date(ad.startAt))}`}
                            {ad.endAt && ` · حتى ${scheduleLabel(new Date(ad.endAt))}`}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-2 text-xs font-bold">
                          <button
                            type="button"
                            onClick={() => setPreviewId(previewId === ad._id ? null : ad._id)}
                            className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                          >
                            {previewId === ad._id ? 'إخفاء المعاينة' : 'معاينة'}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleActive(ad)}
                            className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                          >
                            {ad.isActive ? 'إيقاف' : 'تفعيل'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(ad)}
                            className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(ad)}
                            className="rounded-lg border border-red-500/30 px-3 py-1.5 text-red-400 hover:bg-red-500/10"
                          >
                            حذف
                          </button>
                        </div>
                      </div>

                      {previewId === ad._id && (
                        <div className="mt-4 border-t border-white/5 pt-4">
                          {placement.key === 'top_ticker' ? (
                            <div className="flex h-9 items-center gap-2 overflow-hidden rounded-lg border border-white/5 bg-coal px-4 text-xs font-bold text-neutral-300">
                              {ad.badge && (
                                <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-black text-gold">{ad.badge}</span>
                              )}
                              <span>{ad.title}</span>
                              {ad.subtitle && <span className="font-medium text-neutral-500">— {ad.subtitle}</span>}
                            </div>
                          ) : placement.key === 'right_rail' || placement.key === 'left_rail' ? (
                            /* Rail preview — same width as the storefront
                               rail; the card follows the image's own ratio */
                            <div className="w-44 2xl:w-52">
                              <RailAdCard ad={ad} />
                            </div>
                          ) : placement.key === 'category_spotlight' ? (
                            <div className="max-w-sm">
                              <SpotlightCard ad={ad} />
                            </div>
                          ) : placement.key === 'hero_main' ? (
                            <ImagePlacementPreview ad={ad} spec={placementSpec(placement.key)?.desktop} />
                          ) : (
                            <PromoBanner ad={ad} />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
