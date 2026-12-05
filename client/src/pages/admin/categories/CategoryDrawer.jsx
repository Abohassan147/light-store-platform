import { useEffect, useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../../api/axios';
import Drawer from '../../../components/admin/Drawer';
import Tabs from '../../../components/admin/Tabs';
import ImageUploadField from '../../../components/admin/ImageUploadField';
import IconPicker from '../../../components/admin/IconPicker';
import AspectPreview from '../../../components/admin/AspectPreview';
import { useToast } from '../../../components/ToastProvider';

// Optional English overlay — empty fields fall back to the Arabic for English
// visitors. The whole object is sent on every save (server replaces it).
const EMPTY_EN = {
  name: '',
  description: '',
  imageAlt: '',
  seoTitle: '',
  seoDescription: '',
  seoKeywords: '',
};

const EMPTY = {
  name: '',
  icon: '',
  group: '',
  visible: true,
  sortOrder: 0,
  description: '',
  imageAlt: '',
  imageShowTitle: false,
  seoTitle: '',
  seoDescription: '',
  seoKeywords: '',
  en: { ...EMPTY_EN },
};

const NEW_SECTION = '__new__';

/* Category editor.

   The section field is a <select>, not the free-text input it used to be: a
   `<datalist>` does not constrain typing, so "قسم الالعاب" instead of
   "قسم الألعاب" silently forked a second, near-invisible section on the
   homepage. Creating a section is still possible here — but deliberately, via
   an explicit "قسم جديد" choice. */

export default function CategoryDrawer({
  open,
  category, // null = create mode
  sections = [],
  defaultSection = '',
  onClose,
  onSaved,
}) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [tab, setTab] = useState('basic');
  const [saving, setSaving] = useState(false);
  const [pendingImage, setPendingImage] = useState(null);
  const [entity, setEntity] = useState(null);
  const [newSection, setNewSection] = useState('');
  const [sectionMode, setSectionMode] = useState('existing');

  const editingId = category?._id || null;

  useEffect(() => {
    if (!open) return;
    setForm(
      category
        ? {
            name: category.name || '',
            icon: category.icon || '',
            group: String(category.group || '').trim(),
            visible: category.visible !== false,
            sortOrder: category.sortOrder || 0,
            description: category.description || '',
            imageAlt: category.imageAlt || '',
            imageShowTitle: category.imageShowTitle === true,
            seoTitle: category.seoTitle || '',
            seoDescription: category.seoDescription || '',
            seoKeywords: category.seoKeywords || '',
            en: {
              name: category.en?.name || '',
              description: category.en?.description || '',
              imageAlt: category.en?.imageAlt || '',
              seoTitle: category.en?.seoTitle || '',
              seoDescription: category.en?.seoDescription || '',
              seoKeywords: category.en?.seoKeywords || '',
            },
          }
        : { ...EMPTY, en: { ...EMPTY_EN }, group: defaultSection }
    );
    setEntity(category || null);
    setTab('basic');
    setPendingImage(null);
    setNewSection('');
    setSectionMode('existing');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingId]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setEn = (key, value) => setForm((f) => ({ ...f, en: { ...f.en, [key]: value } }));

  const isDirty = useMemo(() => {
    if (!open) return false;
    return (
      Boolean(pendingImage) ||
      form.name !== (category?.name || '') ||
      form.icon !== (category?.icon || '')
    );
  }, [open, pendingImage, form.name, form.icon, category]);

  /* The most common banner ratio among the sibling categories — an outlier
     makes one homepage row a different height from its neighbours. */
  const targetRatio = useMemo(() => {
    const ratios = sections
      .flatMap((s) => s.categories || [])
      .filter((c) => c.imageWidth > 0 && c.imageHeight > 0 && String(c._id) !== String(editingId))
      .map((c) => c.imageWidth / c.imageHeight);
    if (ratios.length === 0) return 0;
    return ratios.reduce((sum, r) => sum + r, 0) / ratios.length;
  }, [sections, editingId]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setTab('basic');
      toast.error('اسم التصنيف مطلوب');
      return;
    }

    const group = sectionMode === 'new' ? newSection.trim() : form.group;
    setSaving(true);
    try {
      const payload = { ...form, group, sortOrder: Number(form.sortOrder) || 0 };
      const { data: saved } = editingId
        ? await api.put(`/admin/categories/${editingId}`, payload)
        : await api.post('/admin/categories', payload);

      // Create mode defers the banner upload until the record exists
      if (!editingId && pendingImage && saved?._id) {
        const fd = new FormData();
        fd.append('image', pendingImage);
        if (form.imageAlt) fd.append('imageAlt', form.imageAlt);
        try {
          await api.post(`/admin/categories/${saved._id}/image`, fd);
        } catch (err) {
          toast.error(
            apiErrorMessage(err, 'حُفظ التصنيف لكن تعذر رفع اللافتة — افتح تعديله وارفعها مجدداً')
          );
          onSaved?.();
          onClose?.();
          return;
        }
      }

      toast.success(editingId ? 'تم تحديث التصنيف' : 'تمت إضافة التصنيف');
      onSaved?.();
      onClose?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حفظ التصنيف'));
    } finally {
      setSaving(false);
    }
  };

  const sectionNames = sections.map((s) => s.name).filter(Boolean);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      isDirty={isDirty}
      title={editingId ? 'تعديل التصنيف' : 'تصنيف جديد'}
      subtitle={editingId ? category?.name : ''}
      footer={
        <>
          <button type="button" className="btn-quiet" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" form="category-form" disabled={saving} className="btn-primary">
            {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة التصنيف'}
          </button>
        </>
      }
    >
      <form id="category-form" onSubmit={handleSave}>
        <Tabs
          tabs={[
            { key: 'basic', label: 'أساسي' },
            { key: 'image', label: 'اللافتة' },
            { key: 'seo', label: 'SEO' },
            { key: 'english', label: 'English (اختياري)' },
          ]}
          value={tab}
          onChange={setTab}
          className="mb-5"
        />

        <Tabs.Panel when="basic" value={tab}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">الاسم *</label>
                <input
                  className="input"
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                />
              </div>
              <div>
                <label className="label">الأيقونة</label>
                <IconPicker value={form.icon} onChange={(icon) => set('icon', icon)} />
                <p className="field-hint">
                  تظهر بجانب اسم التصنيف في الرئيسية والقوائم. الأيقونات القديمة (إيموجي) تبقى كما
                  هي حتى تختار بديلاً.
                </p>
              </div>
            </div>

            <div>
              <label className="label">القسم في الصفحة الرئيسية</label>
              <select
                className="input"
                value={sectionMode === 'new' ? NEW_SECTION : form.group}
                onChange={(e) => {
                  if (e.target.value === NEW_SECTION) {
                    setSectionMode('new');
                  } else {
                    setSectionMode('existing');
                    set('group', e.target.value);
                  }
                }}
              >
                <option value="">بدون قسم — يظهر كصف مستقل</option>
                {sectionNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                <option value={NEW_SECTION}>＋ قسم جديد…</option>
              </select>

              {sectionMode === 'new' && (
                <input
                  className="input mt-2"
                  autoFocus
                  maxLength={60}
                  value={newSection}
                  onChange={(e) => setNewSection(e.target.value)}
                  placeholder="اسم القسم الجديد — مثال: قسم الألعاب"
                />
              )}
              <p className="field-hint">
                التصنيفات التي تشترك في نفس القسم تُعرض معاً تحت لافتة واحدة في الرئيسية.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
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
              <label className="flex cursor-pointer items-end gap-2 pb-3 text-sm text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.visible}
                  onChange={(e) => set('visible', e.target.checked)}
                  className="h-4 w-4 accent-gold"
                />
                ظاهر للعملاء
              </label>
            </div>

            <div>
              <label className="label">وصف مختصر (يظهر في صفحة التصنيف)</label>
              <textarea
                className="input min-h-20"
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
              />
            </div>
          </div>
        </Tabs.Panel>

        <Tabs.Panel when="image" value={tab}>
          <ImageUploadField
            api={api}
            entity={entity}
            uploadPath={editingId ? `/admin/categories/${editingId}/image` : ''}
            imageAlt={form.imageAlt}
            onAltChange={(v) => set('imageAlt', v)}
            onUploaded={(updated) => {
              setEntity(updated);
              onSaved?.({ silent: true });
              toast.success('تم تحديث اللافتة');
            }}
            onPendingFile={setPendingImage}
          />

          {/* The storefront draws this banner UNCROPPED at its natural size —
              the upload field's cover thumbnail alone would misrepresent it */}
          {entity?.image && (
            <div className="mt-4">
              <p className="label">كما ستظهر في الرئيسية</p>
              <AspectPreview
                src={entity.image}
                alt={entity.imageAlt || entity.name}
                width={entity.imageWidth}
                height={entity.imageHeight}
                mode="natural"
                targetRatio={targetRatio}
              />
            </div>
          )}

          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-neutral-300">
            <input
              type="checkbox"
              checked={form.imageShowTitle}
              onChange={(e) => set('imageShowTitle', e.target.checked)}
              className="h-4 w-4 accent-gold"
            />
            اكتب اسم التصنيف فوق الصورة
          </label>
          <p className="field-hint">
            اتركه مغلقاً إذا كانت الصورة تحتوي الاسم أصلاً — وإلا سيظهر مرتين. اللافتة لا تظهر على
            الجوال إطلاقاً (توفيراً للبيانات).
          </p>
        </Tabs.Panel>

        <Tabs.Panel when="seo" value={tab}>
          <p className="alert-info mb-4 text-[11px]">
            كل الحقول اختيارية — إذا تُركت فارغة يولّدها الموقع من اسم التصنيف ووصفه.
          </p>
          <div className="space-y-4">
            <div>
              <label className="label">عنوان SEO</label>
              <input
                className="input"
                value={form.seoTitle}
                onChange={(e) => set('seoTitle', e.target.value)}
              />
            </div>
            <div>
              <label className="label">وصف SEO</label>
              <textarea
                className="input min-h-20"
                value={form.seoDescription}
                onChange={(e) => set('seoDescription', e.target.value)}
              />
            </div>
            <div>
              <label className="label">كلمات مفتاحية (مفصولة بفاصلة)</label>
              <input
                className="input"
                value={form.seoKeywords}
                onChange={(e) => set('seoKeywords', e.target.value)}
              />
            </div>
          </div>
        </Tabs.Panel>

        <Tabs.Panel when="english" value={tab}>
          <p className="alert-info mb-4 text-[11px]">
            المحتوى الإنجليزي اختياري بالكامل — أي حقل يُترك فارغاً سيُعرض بالعربية للزوار
            الإنجليز. اسم القسم في الرئيسية يُترجم من صفحة التصنيفات نفسها، لا من هنا.
          </p>
          <div className="space-y-4">
            <div>
              <label className="label">اسم التصنيف بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.name}
                onChange={(e) => setEn('name', e.target.value)}
              />
            </div>
            <div>
              <label className="label">الوصف المختصر بالإنجليزية</label>
              <textarea
                className="input min-h-20"
                dir="ltr"
                value={form.en.description}
                onChange={(e) => setEn('description', e.target.value)}
              />
            </div>
            <div>
              <label className="label">النص البديل للافتة بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.imageAlt}
                onChange={(e) => setEn('imageAlt', e.target.value)}
              />
            </div>
            <div>
              <label className="label">عنوان SEO بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.seoTitle}
                onChange={(e) => setEn('seoTitle', e.target.value)}
              />
            </div>
            <div>
              <label className="label">وصف SEO بالإنجليزية</label>
              <textarea
                className="input min-h-20"
                dir="ltr"
                value={form.en.seoDescription}
                onChange={(e) => setEn('seoDescription', e.target.value)}
              />
            </div>
            <div>
              <label className="label">كلمات مفتاحية بالإنجليزية (مفصولة بفاصلة)</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.seoKeywords}
                onChange={(e) => setEn('seoKeywords', e.target.value)}
              />
            </div>
          </div>
        </Tabs.Panel>
      </form>
    </Drawer>
  );
}
