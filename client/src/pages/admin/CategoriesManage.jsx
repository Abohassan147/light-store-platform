import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import PageHeader from '../../components/admin/PageHeader';
import DataToolbar from '../../components/admin/DataToolbar';
import FilterChips from '../../components/admin/FilterChips';
import useResource from '../../components/admin/useResource';
import { useToast } from '../../components/ToastProvider';
import { useConfirm } from '../../components/admin/ConfirmDialog';
import Ico from '../../components/admin/Ico';
import CategoryDrawer from './categories/CategoryDrawer';
import SectionCard from './categories/SectionCard';
import { NO_SECTION, buildCatalogTree } from '../../lib/catalogTree';

/* Sections and categories, in one section-first view.

   The old page put the full flat category list first and buried section
   management underneath it, so with twenty categories the two halves of the
   same job were a long scroll apart — and neither had search, filters, or any
   success feedback at all.

   Now the page IS the hierarchy: each section card holds its own categories,
   in the order the homepage renders them. */

const FILTERS = [
  { value: '', label: 'كل التصنيفات' },
  { value: 'empty', label: 'بلا منتجات' },
  { value: 'hidden', label: 'مخفية' },
  { value: 'visible', label: 'ظاهرة' },
  { value: 'no-section', label: 'بلا قسم' },
];

export default function CategoriesManage() {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();

  const categories = useResource(() => api.get('/admin/categories').then(({ data }) => data), []);
  const services = useResource(() => api.get('/admin/services').then(({ data }) => data), []);
  const groups = useResource(() => api.get('/admin/home-groups').then(({ data }) => data), []);

  const [drawer, setDrawer] = useState(null); // { category } | { defaultSection }
  const [busySection, setBusySection] = useState('');

  const cats = categories.data || [];
  const list = services.data || [];
  const records = groups.data || [];

  const search = params.get('q') || '';
  const filter = params.get('filter') || '';

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: key === 'q' });
  };

  const recordByName = useMemo(
    () => new Map(records.map((r) => [String(r.name).trim(), r])),
    [records]
  );

  /* The most common banner aspect across categories — an outlier makes one
     homepage row a different height from all its neighbours. */
  const targetRatio = useMemo(() => {
    const ratios = cats
      .filter((c) => c.imageWidth > 0 && c.imageHeight > 0)
      .map((c) => c.imageWidth / c.imageHeight);
    if (ratios.length === 0) return 0;
    return ratios.reduce((sum, r) => sum + r, 0) / ratios.length;
  }, [cats]);

  const tree = useMemo(() => {
    const full = buildCatalogTree(cats, list);
    const q = search.trim().toLowerCase();
    if (!q && !filter) return full;

    return full
      .map((entry) => ({
        ...entry,
        categories: entry.categories.filter((cat) => {
          if (q) {
            const haystack = `${cat.name} ${cat.slug || ''}`.toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          switch (filter) {
            case 'empty':
              return cat.productCount === 0;
            case 'hidden':
              return cat.visible === false;
            case 'visible':
              return cat.visible !== false;
            case 'no-section':
              return !String(cat.group || '').trim();
            default:
              return true;
          }
        }),
      }))
      // A section whose categories all filtered out is noise, not information
      .filter((entry) => entry.categories.length > 0);
  }, [cats, list, search, filter]);

  const reloadAll = async () => {
    await Promise.all([categories.reload(), groups.reload()]);
  };

  /* A section may exist only as a name typed onto a category, with no
     HomeGroup record to hold its banner. Materialise one on first use — the
     same lazy-create the previous page did. */
  const ensureRecord = async (name) => {
    const existing = recordByName.get(String(name).trim());
    if (existing) return existing;
    const { data } = await api.post('/admin/home-groups', { name });
    await groups.reload();
    return data;
  };

  const withSectionBusy = async (name, fn, { success, failure }) => {
    setBusySection(name);
    try {
      await fn();
      if (success) toast.success(success);
    } catch (err) {
      toast.error(apiErrorMessage(err, failure));
    } finally {
      setBusySection('');
    }
  };

  /* Category delete — the server refuses when services still reference the
     category (routes/admin.js DELETE /categories/:id), so the confirm dialog
     sets expectations up front instead of letting the request bounce. */
  const deleteCategory = async (cat) => {
    const ok = await confirm({
      title: `حذف التصنيف «${cat.name}»؟`,
      body:
        cat.productCount > 0
          ? `هذا التصنيف فيه ${cat.productCount} منتج — الحذف سيُرفض حتى تنقل المنتجات لتصنيف آخر (من زر «منتج» بجانب التصنيف).`
          : 'حذف نهائي للتصنيف وصورته — لا يمكن التراجع.',
      confirmLabel: 'حذف التصنيف',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/admin/categories/${cat._id}`);
      toast.success(`حُذف التصنيف «${cat.name}»`);
      await categories.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حذف التصنيف'));
    }
  };

  const toggleVisible = async (cat) => {
    try {
      // Deliberately a full PUT: there is no dedicated visibility endpoint for
      // categories, and PUT /categories/:id is the documented update path.
      const { data } = await api.put(`/admin/categories/${cat._id}`, {
        name: cat.name,
        icon: cat.icon,
        group: cat.group,
        sortOrder: cat.sortOrder,
        visible: cat.visible === false,
      });
      categories.patchItem(data._id, data);
      toast.success(data.visible ? `أصبح «${data.name}» ظاهراً` : `أُخفي «${data.name}»`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر تغيير حالة الظهور'));
    }
  };

  const renameSection = async (entry, name) => {
    if (!name || name === entry.name) return;
    await withSectionBusy(
      entry.name,
      async () => {
        const rec = await ensureRecord(entry.name);
        await api.put(`/admin/home-groups/${rec._id}`, { name });
        await reloadAll();
      },
      { success: `تم تغيير اسم القسم إلى «${name}»`, failure: 'تعذر تغيير اسم القسم' }
    );
  };

  const deleteSection = async (entry) => {
    const ok = await confirm({
      title: `حذف القسم «${entry.name}»؟`,
      body: `لن تُحذف أي تصنيفات أو منتجات — ${entry.categories.length} تصنيف سيعود ليظهر بشكل مستقل في الرئيسية.`,
      confirmLabel: 'حذف القسم',
      tone: 'danger',
    });
    if (!ok) return;

    await withSectionBusy(
      entry.name,
      async () => {
        const rec = await ensureRecord(entry.name);
        await api.delete(`/admin/home-groups/${rec._id}`);
        await reloadAll();
      },
      { success: `حُذف القسم «${entry.name}»`, failure: 'تعذر حذف القسم' }
    );
  };

  const uploadBanner = async (entry, file) => {
    await withSectionBusy(
      entry.name,
      async () => {
        const rec = await ensureRecord(entry.name);
        const fd = new FormData();
        fd.append('image', file);
        await api.post(`/admin/home-groups/${rec._id}/image`, fd);
        await groups.reload();
      },
      { success: `تم تحديث لافتة «${entry.name}»`, failure: 'تعذر رفع اللافتة' }
    );
  };

  const removeBanner = async (entry, rec) => {
    const ok = await confirm({
      title: `حذف لافتة «${entry.name}»؟`,
      body: 'سيعود التصميم الذهبي الافتراضي في الصفحة الرئيسية.',
      confirmLabel: 'حذف اللافتة',
      tone: 'danger',
    });
    if (!ok) return;

    await withSectionBusy(
      entry.name,
      async () => {
        await api.delete(`/admin/home-groups/${rec._id}/image`);
        await groups.reload();
      },
      { success: 'حُذفت اللافتة', failure: 'تعذر حذف اللافتة' }
    );
  };

  /* English display name/alt for the section (HomeGroup.en) — display-only
     overlay; the Arabic name stays the join key on the categories. */
  const saveSectionSettings = async (entry, payload) => {
    await withSectionBusy(
      entry.name,
      async () => {
        const rec = await ensureRecord(entry.name);
        await api.put(`/admin/home-groups/${rec._id}`, payload);
        await groups.reload();
      },
      {
        success: `حُفظت إعدادات قسم «${entry.name}»`,
        failure: 'تعذر حفظ إعدادات القسم',
      }
    );
  };

  const toggleBannerTitle = async (rec, showTitle) => {
    try {
      await api.put(`/admin/home-groups/${rec._id}`, { showTitle });
      await groups.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حفظ الإعداد'));
    }
  };

  const chips = [];
  if (search) chips.push({ key: 'q', label: `بحث: ${search}`, onClear: () => setParam('q', '') });
  if (filter) {
    chips.push({
      key: 'filter',
      label: FILTERS.find((f) => f.value === filter)?.label || filter,
      onClear: () => setParam('filter', ''),
    });
  }

  const sectionCount = cats.filter((c) => String(c.group || '').trim()).length
    ? new Set(cats.map((c) => String(c.group || '').trim()).filter(Boolean)).size
    : 0;

  if (categories.loading && !categories.data) return <Loader />;
  if (categories.error) return <p className="alert-error">{categories.error}</p>;

  return (
    <div>
      <PageHeader
        title="التصنيفات والأقسام"
        subtitle="القسم يجمع عدة تصنيفات تحت لافتة واحدة في الصفحة الرئيسية — والترتيب هنا هو ترتيب العرض هناك"
        stats={[
          { label: 'قسم', value: sectionCount },
          { label: 'تصنيف', value: cats.length },
        ]}
        actions={
          <button type="button" className="btn-primary" onClick={() => setDrawer({ defaultSection: '' })}>
            + تصنيف جديد
          </button>
        }
      />

      <DataToolbar
        search={search}
        onSearchChange={(value) => setParam('q', value)}
        placeholder="ابحث باسم التصنيف أو رابطه…"
        filters={[
          {
            key: 'filter',
            label: 'تصفية',
            value: filter,
            options: FILTERS,
            onChange: (value) => setParam('filter', value),
          },
        ]}
      />

      <FilterChips
        chips={chips}
        onClearAll={() => {
          const next = new URLSearchParams(params);
          next.delete('q');
          next.delete('filter');
          setParams(next);
        }}
      />

      {tree.length === 0 ? (
        <EmptyState
          icon={<Ico name={cats.length === 0 ? 'emptyCategories' : 'emptySearch'} />}
          title={cats.length === 0 ? 'لا توجد تصنيفات بعد' : 'لا توجد نتائج مطابقة'}
          description={
            cats.length === 0
              ? 'أنشئ أول تصنيف من زر «تصنيف جديد» بالأعلى'
              : 'جرّب تغيير البحث أو التصفية'
          }
        />
      ) : (
        <div className="space-y-4">
          {tree.map((entry) => (
            <SectionCard
              key={entry.key}
              entry={entry}
              record={entry.key === NO_SECTION ? null : recordByName.get(entry.name)}
              targetRatio={targetRatio}
              busy={busySection === entry.name}
              onEditCategory={(cat) => setDrawer({ category: cat })}
              onAddCategory={(sectionName) => setDrawer({ defaultSection: sectionName })}
              onToggleVisible={toggleVisible}
              onDeleteCategory={deleteCategory}
              onRename={renameSection}
              onDeleteSection={deleteSection}
              onUploadBanner={uploadBanner}
              onRemoveBanner={removeBanner}
              onToggleBannerTitle={toggleBannerTitle}
              onSaveSettings={saveSectionSettings}
            />
          ))}
        </div>
      )}

      <CategoryDrawer
        open={Boolean(drawer)}
        category={drawer?.category || null}
        sections={tree}
        defaultSection={drawer?.defaultSection || ''}
        onClose={() => setDrawer(null)}
        onSaved={(options) => {
          if (options?.silent) {
            categories.reload();
            return;
          }
          reloadAll();
        }}
      />
    </div>
  );
}
