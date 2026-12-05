import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import ImageUploadField from '../../components/admin/ImageUploadField';
import { SearchIcon } from '../../components/icons';

/* Optional English content (server overlays it for English visitors; empty
   fields fall back to the Arabic). `tags` is comma text in the form like the
   base field, but the API expects an ARRAY for en.tags — converted on save. */
const emptyEn = {
  title: '',
  description: '',
  shortDescription: '',
  fullDescription: '',
  challenge: '',
  solution: '',
  results: '',
  tags: '',
  category: '',
  imageAlt: '',
  galleryAlts: [],
};

const emptyForm = {
  title: '',
  slug: '',
  description: '',
  shortDescription: '',
  fullDescription: '',
  challenge: '',
  solution: '',
  results: '',
  technologies: '',
  tags: '',
  clientName: '',
  projectDate: '',
  category: '',
  image: '',
  imageAlt: '',
  link: '',
  featured: false,
  visible: true,
  sortOrder: 0,
  en: { ...emptyEn },
};

const listToText = (arr) => (Array.isArray(arr) ? arr.join('، ') : arr || '');
const textToList = (text) =>
  String(text || '')
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean);
const dateToInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/* Multi-image gallery for a SAVED portfolio item: upload appends (max 12
   server-side), delete removes by position — S3 objects are cleaned up by the
   server only when unused elsewhere. */
function GalleryManager({ item, onChanged, onError }) {
  const [busy, setBusy] = useState(false);

  if (!item) return null;
  const gallery = item.gallery || [];

  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    onError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const { data } = await api.post(`/admin/portfolio/${item._id}/gallery`, fd);
      // `appended` lets the parent keep en.galleryAlts aligned by index
      onChanged(data, { appended: true });
    } catch (err) {
      onError(apiErrorMessage(err, 'تعذر رفع صورة المعرض'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (index) => {
    if (!window.confirm('حذف هذه الصورة من معرض المشروع؟')) return;
    setBusy(true);
    onError('');
    try {
      const { data } = await api.delete(`/admin/portfolio/${item._id}/gallery/${index}`);
      onChanged(data, { removedIndex: index });
    } catch (err) {
      onError(apiErrorMessage(err, 'تعذر حذف صورة المعرض'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <label className="label">معرض صور المشروع ({gallery.length}/12)</label>
      <div className="flex flex-wrap gap-3">
        {gallery.map((img, i) => (
          <div key={`${img.url}-${i}`} className="group relative">
            <img
              src={img.url}
              alt={img.alt || ''}
              className="h-20 w-28 rounded-lg border border-white/10 object-cover"
            />
            <button
              type="button"
              onClick={() => remove(i)}
              disabled={busy}
              className="absolute -end-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] font-black text-white opacity-0 transition group-hover:opacity-100 disabled:opacity-30"
              aria-label={`حذف الصورة ${i + 1}`}
            >
              ✕
            </button>
          </div>
        ))}
        {gallery.length < 12 && (
          <label className={`flex h-20 w-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 text-xs text-neutral-500 transition hover:border-gold/40 hover:text-gold ${busy ? 'pointer-events-none opacity-40' : ''}`}>
            <span className="text-lg leading-none">＋</span>
            {busy ? 'جارٍ الرفع...' : 'إضافة صورة'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                upload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}

export default function PortfolioManage() {
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [pendingImage, setPendingImage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const load = () =>
    api
      .get('/admin/portfolio')
      .then(({ data }) => setItems(data))
      .catch(() => setError('تعذر تحميل الأعمال'));

  useEffect(() => {
    load();
  }, []);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const editingItem = editingId ? items?.find((i) => i._id === editingId) : null;

  const filtered = useMemo(() => {
    if (!items) return [];
    let list = items;
    if (filterStatus === 'visible') list = list.filter((i) => i.visible);
    if (filterStatus === 'hidden') list = list.filter((i) => !i.visible);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.category || '').toLowerCase().includes(q) ||
          (i.description || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [items, search, filterStatus]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setEn = (key, value) => setForm((f) => ({ ...f, en: { ...f.en, [key]: value } }));
  const setGalleryAlt = (index, value) =>
    setForm((f) => {
      const alts = [...(f.en.galleryAlts || [])];
      while (alts.length <= index) alts.push('');
      alts[index] = value;
      return { ...f, en: { ...f.en, galleryAlts: alts } };
    });

  const openCreate = () => {
    setEditingId(null);
    setPendingImage(null);
    setForm({ ...emptyForm });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openEdit = (item) => {
    setEditingId(item._id);
    setPendingImage(null);
    setForm({
      title: item.title,
      slug: item.slug || '',
      description: item.description || '',
      shortDescription: item.shortDescription || '',
      fullDescription: item.fullDescription || '',
      challenge: item.challenge || '',
      solution: item.solution || '',
      results: item.results || '',
      technologies: listToText(item.technologies),
      tags: listToText(item.tags),
      clientName: item.clientName || '',
      projectDate: dateToInput(item.projectDate),
      category: item.category || '',
      image: item.image || '',
      imageAlt: item.imageAlt || '',
      link: item.link || '',
      featured: !!item.featured,
      visible: item.visible,
      sortOrder: item.sortOrder || 0,
      en: {
        title: item.en?.title || '',
        description: item.en?.description || '',
        shortDescription: item.en?.shortDescription || '',
        fullDescription: item.en?.fullDescription || '',
        challenge: item.en?.challenge || '',
        solution: item.en?.solution || '',
        results: item.en?.results || '',
        tags: listToText(item.en?.tags),
        category: item.en?.category || '',
        imageAlt: item.en?.imageAlt || '',
        // Padded/truncated to the CURRENT gallery so the inputs align by index
        galleryAlts: (item.gallery || []).map((_, i) => item.en?.galleryAlts?.[i] || ''),
      },
    });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyUpdated = (updated) => {
    setItems((list) => list.map((i) => (i._id === updated._id ? updated : i)));
    setForm((f) => (f ? { ...f, image: updated.image || '', imageAlt: updated.imageAlt || '' } : f));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const payload = { ...form, sortOrder: Number(form.sortOrder) || 0 };
    try {
      let saved;
      if (editingId) {
        ({ data: saved } = await api.put(`/admin/portfolio/${editingId}`, payload));
      } else {
        ({ data: saved } = await api.post('/admin/portfolio', payload));
      }
      if (!editingId && pendingImage) {
        const fd = new FormData();
        fd.append('image', pendingImage);
        if (form.imageAlt) fd.append('imageAlt', form.imageAlt);
        try {
          await api.post(`/admin/portfolio/${saved._id}/image`, fd);
        } catch (err) {
          flash('حُفظ العمل لكن تعذر رفع الصورة — افتح تعديل العمل وارفعها مجدداً');
          setForm(null);
          setPendingImage(null);
          await load();
          setSaving(false);
          setError(apiErrorMessage(err, ''));
          return;
        }
      }
      setForm(null);
      setEditingId(null);
      setPendingImage(null);
      await load();
      flash(editingId ? '✔ تم تحديث العمل' : '✔ تمت إضافة العمل');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ العمل'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    const warning = item.imageKey
      ? `حذف العمل "${item.title}" نهائياً؟\nستحذف صورته من S3 أيضاً إن لم تكن مستخدمة في مكان آخر.`
      : `حذف العمل "${item.title}" نهائياً؟`;
    if (!window.confirm(warning)) return;
    try {
      await api.delete(`/admin/portfolio/${item._id}`);
      await load();
      flash('✔ تم حذف العمل');
    } catch {
      setError('تعذر حذف العمل');
    }
  };

  const toggleVisibility = async (item) => {
    try {
      const { data } = await api.patch(`/admin/portfolio/${item._id}/visibility`);
      setItems((list) => list.map((i) => (i._id === data._id ? data : i)));
      flash(data.visible ? '✔ العمل ظاهر الآن في الموقع' : '✔ تم إخفاء العمل من الموقع');
    } catch {
      setError('تعذر تحديث العمل');
    }
  };

  if (!items) return <Loader />;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-white">إدارة الأعمال السابقة</h1>
          <p className="mt-1 text-xs text-neutral-500">
            {items.length} عمل · {items.filter((i) => i.visible).length} منشور ·{' '}
            {items.filter((i) => !i.visible).length} مخفي
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-gold px-5 py-2.5 text-sm">
          + عمل جديد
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

      {form && (
        <form onSubmit={handleSave} className="card mb-8 space-y-4 !border-gold/20">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-white">
              {editingId ? `تعديل: ${form.title}` : 'عمل جديد'}
            </h2>
            <button type="button" onClick={() => setForm(null)} className="text-sm text-neutral-500 hover:text-white">
              ✕ إغلاق
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">العنوان *</label>
              <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} required />
            </div>
            <div>
              <label className="label">المعرّف في الرابط (slug — يُولَّد تلقائياً إن تُرك فارغاً)</label>
              <input className="input" dir="ltr" value={form.slug} onChange={(e) => set('slug', e.target.value)} placeholder="my-project" />
            </div>
            <div>
              <label className="label">التصنيف (نص حر)</label>
              <input className="input" value={form.category} onChange={(e) => set('category', e.target.value)} placeholder="مثال: بوت ديسكورد / موقع ويب / شعار" />
            </div>
            <div>
              <label className="label">وسوم (افصل بينها بفاصلة)</label>
              <input className="input" value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="ديسكورد، أتمتة، لوحة تحكم" />
            </div>
            <div className="sm:col-span-2">
              <label className="label">وصف مختصر (يظهر في البطاقة ونتائج البحث)</label>
              <textarea className="input min-h-16" maxLength={300} value={form.shortDescription} onChange={(e) => set('shortDescription', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">الوصف الكامل (صفحة المشروع)</label>
              <textarea className="input min-h-28" value={form.fullDescription} onChange={(e) => set('fullDescription', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">الوصف القديم (يبقى كما هو للسجلات السابقة)</label>
              <textarea className="input min-h-16" value={form.description} onChange={(e) => set('description', e.target.value)} />
            </div>
            <div>
              <label className="label">🎯 التحدي (اختياري)</label>
              <textarea className="input min-h-20" value={form.challenge} onChange={(e) => set('challenge', e.target.value)} />
            </div>
            <div>
              <label className="label">💡 الحل (اختياري)</label>
              <textarea className="input min-h-20" value={form.solution} onChange={(e) => set('solution', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">📈 النتائج (اختياري)</label>
              <textarea className="input min-h-20" value={form.results} onChange={(e) => set('results', e.target.value)} />
            </div>
            <div>
              <label className="label">التقنيات/الخدمات (افصل بينها بفاصلة)</label>
              <input className="input" value={form.technologies} onChange={(e) => set('technologies', e.target.value)} placeholder="React، Node.js، Discord.js" />
            </div>
            <div>
              <label className="label">اسم العميل (يظهر للعامة فقط إن عُبّئ)</label>
              <input className="input" value={form.clientName} onChange={(e) => set('clientName', e.target.value)} />
            </div>
            <div>
              <label className="label">تاريخ المشروع (اختياري)</label>
              <input className="input" type="date" value={form.projectDate} onChange={(e) => set('projectDate', e.target.value)} />
            </div>
            <div>
              <label className="label">رابط المعاينة (اختياري)</label>
              <input className="input" dir="ltr" value={form.link} onChange={(e) => set('link', e.target.value)} placeholder="https://..." />
            </div>
            <div className="sm:col-span-2">
              <label className="label">صورة الغلاف</label>
              <ImageUploadField
                api={api}
                entity={editingItem}
                uploadPath={editingId ? `/admin/portfolio/${editingId}/image` : ''}
                imageAlt={form.imageAlt}
                onAltChange={(v) => set('imageAlt', v)}
                onUploaded={(updated) => {
                  applyUpdated(updated);
                  flash('✔ تم تحديث الصورة');
                }}
                onPendingFile={setPendingImage}
              />
            </div>
            {editingId && (
              <div className="sm:col-span-2">
                <GalleryManager
                  item={editingItem}
                  onChanged={(updated) => {
                    setItems((list) => list.map((i) => (i._id === updated._id ? updated : i)));
                    flash('✔ تم تحديث معرض الصور');
                  }}
                  onError={setError}
                />
              </div>
            )}
            {!editingId && (
              <p className="sm:col-span-2 rounded-lg border border-white/10 bg-coal px-4 py-2.5 text-xs text-neutral-500">
                معرض الصور المتعددة يصبح متاحاً بعد حفظ العمل (افتح تعديل العمل)
              </p>
            )}
            <div>
              <label className="label">ترتيب العرض (الأصغر يظهر أولاً)</label>
              <input className="input" type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input type="checkbox" checked={form.visible} onChange={(e) => set('visible', e.target.checked)} className="h-4 w-4 accent-gold" />
              منشور في الموقع (صفحة أعمالنا)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
              <input type="checkbox" checked={form.featured} onChange={(e) => set('featured', e.target.checked)} className="h-4 w-4 accent-gold" />
              ⭐ مشروع مميز
            </label>
          </div>
          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">{error}</p>
          )}
          <div className="flex gap-3">
            <button type="submit" disabled={saving} className="btn-gold px-6 py-2.5 text-sm">
              {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة العمل'}
            </button>
            <button type="button" onClick={() => setForm(null)} className="btn-outline px-6 py-2.5 text-sm">
              إلغاء
            </button>
          </div>
        </form>
      )}

      {/* Search + filters */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <input
            className="input !py-2.5 ps-10 text-sm"
            placeholder="ابحث بالعنوان أو التصنيف..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <SearchIcon className="absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
        </div>
        <select className="input !w-auto !py-2.5 text-sm" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
          <option value="">الكل</option>
          <option value="visible">منشور</option>
          <option value="hidden">مخفي</option>
        </select>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon="🖼️"
          title="لا توجد أعمال بعد"
          description="أضف نماذج من مشاريعك ليراها الزوار في صفحة أعمالنا — العمل المنشور يظهر مباشرة في الموقع"
          action={
            <button type="button" onClick={openCreate} className="btn-gold mt-2 px-6 py-2 text-sm">
              + أضف أول عمل
            </button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState icon="🔍" title="لا توجد نتائج مطابقة" description="جرّب تغيير البحث أو الفلتر" />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <div key={item._id} className="card flex flex-wrap items-center gap-4 !p-4">
              {item.image ? (
                <img
                  src={item.image}
                  alt={item.imageAlt || item.title}
                  className="h-14 w-20 shrink-0 rounded-lg border border-white/5 object-cover"
                />
              ) : (
                <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded-lg border border-white/5 bg-coal text-gold/40">
                  ✦
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-white">{item.title}</h3>
                  {item.visible ? (
                    <span className="badge bg-emerald-500/10 text-emerald-400 ring-1 ring-emerald-500/30">منشور</span>
                  ) : (
                    <span className="badge bg-neutral-500/10 text-neutral-400 ring-1 ring-neutral-500/30">مخفي</span>
                  )}
                </div>
                <p className="mt-1 truncate text-xs text-neutral-500">
                  {item.category || 'بدون تصنيف'} · ترتيب: {item.sortOrder ?? 0}
                  {item.link ? ' · له رابط معاينة' : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => toggleVisibility(item)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                >
                  {item.visible ? 'إخفاء' : 'نشر'}
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(item)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-neutral-300 hover:border-gold/40 hover:text-gold"
                >
                  تعديل
                </button>
                <button type="button" onClick={() => handleDelete(item)} className="rounded-lg border border-red-500/30 px-3 py-1.5 text-red-400 hover:bg-red-500/10">
                  حذف
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
