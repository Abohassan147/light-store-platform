import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import EmptyState from '../../components/EmptyState';
import PageHeader from '../../components/admin/PageHeader';
import DataToolbar from '../../components/admin/DataToolbar';
import FilterChips from '../../components/admin/FilterChips';
import BulkBar from '../../components/admin/BulkBar';
import useResource from '../../components/admin/useResource';
import useAdminPrefs from '../../components/admin/useAdminPrefs';
import { useToast } from '../../components/ToastProvider';
import Ico from '../../components/admin/Ico';
import { useConfirm } from '../../components/admin/ConfirmDialog';
import CatalogBrowser from './services/CatalogBrowser';
import ServiceDrawer from './services/ServiceDrawer';
import ServiceGridCard from './services/ServiceGridCard';
import ServiceTable from './services/ServiceTable';
import { servicePricingIssue } from '../../lib/serviceForm';
import {
  buildCatalogTree,
  orphanServices,
  servicesInCategory,
  servicesInSection,
  sectionKeyOfCategory,
} from '../../lib/catalogTree';

/* Products.

   Navigation is a drill-down: section → category → products, the same shape
   the storefront homepage uses. The old page was one flat list behind a
   category <select> that never showed which section a category belonged to,
   so locating a product meant already knowing where it lived.

   Every view coordinate lives in the URL (?section=&category=&edit=&q=…), so
   a view is linkable, the Back button steps back up the tree and closes the
   drawer, and the dashboard's alerts can deep-link straight to a filter. */

const STATUS_FILTERS = [
  { value: '', label: 'كل الحالات' },
  { value: 'available', label: 'متاحة' },
  { value: 'unavailable', label: 'غير متاحة' },
  { value: 'featured', label: 'مميّزة' },
  { value: 'discounted', label: 'عليها خصم' },
  { value: 'issue', label: 'بها مشكلة تسعير' },
];

const SORTS = [
  { value: 'order', label: 'الترتيب اليدوي' },
  { value: 'newest', label: 'الأحدث' },
  { value: 'title', label: 'الاسم (أ-ي)' },
  { value: 'price-desc', label: 'الأعلى سعراً' },
  { value: 'price-asc', label: 'الأقل سعراً' },
];

export default function ServicesManage() {
  const [params, setParams] = useSearchParams();
  const [prefs, setPref] = useAdminPrefs();
  const toast = useToast();
  const confirm = useConfirm();

  const services = useResource(() => api.get('/admin/services').then(({ data }) => data), []);
  const categories = useResource(() => api.get('/admin/categories').then(({ data }) => data), []);

  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState({ key: '', dir: 'asc' });
  const lastClicked = useRef(null);

  const list = services.data || [];
  const cats = categories.data || [];

  // ---- URL state ----
  const section = params.get('section') || '';
  const category = params.get('category') || '';
  const search = params.get('q') || '';
  // ?issue=pricing is the dashboard alert's deep link — an alias for the
  // "pricing problem" status filter
  const status = params.get('status') || (params.get('issue') === 'pricing' ? 'issue' : '');
  const sortBy = params.get('sort') || 'order';
  const editing = params.get('edit') || '';
  const showingOrphans = params.get('view') === 'orphans';

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    // Changing what is listed invalidates a selection made on the old list
    if (key !== 'edit') setSelected(new Set());
    setParams(next, { replace: key === 'q' });
  };

  const setParamsBulk = (updates) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSelected(new Set());
    setParams(next);
  };

  // ---- derived catalog ----
  const tree = useMemo(() => buildCatalogTree(cats, list), [cats, list]);
  const orphans = useMemo(() => orphanServices(cats, list), [cats, list]);

  /* A deep link may name only the category (the dashboard links that way);
     resolve its section so the breadcrumb is complete. */
  const effectiveSection = section || (category ? sectionKeyOfCategory(cats, category) : '');

  const scoped = useMemo(() => {
    if (showingOrphans) return orphans;
    if (category) return servicesInCategory(list, category);
    if (effectiveSection) return servicesInSection(tree, list, effectiveSection);
    return list;
  }, [showingOrphans, orphans, category, effectiveSection, list, tree]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let result = scoped.filter((s) => {
      if (q) {
        const haystack = `${s.title} ${s.shortDescription || ''} ${s.slug || ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      switch (status) {
        case 'available':
          return s.available !== false;
        case 'unavailable':
          return s.available === false;
        case 'featured':
          return !!s.featured;
        case 'discounted':
          return !!s.discount?.enabled;
        case 'issue':
          return !!servicePricingIssue(s);
        default:
          return true;
      }
    });

    const byPrice = (s) => Number(s.priceAmount) || 0;
    const comparators = {
      order: (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
      newest: (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      title: (a, b) => String(a.title).localeCompare(String(b.title), 'ar'),
      'price-desc': (a, b) => byPrice(b) - byPrice(a),
      'price-asc': (a, b) => byPrice(a) - byPrice(b),
    };
    result = [...result].sort(comparators[sortBy] || comparators.order);

    // Table header sorting overrides the toolbar's sort while active
    if (sort.key) {
      const pick = {
        title: (s) => String(s.title || ''),
        category: (s) => String(s.category?.name || ''),
        price: (s) => Number(s.priceAmount) || 0,
        sortOrder: (s) => Number(s.sortOrder) || 0,
      }[sort.key];
      if (pick) {
        result = [...result].sort((a, b) => {
          const av = pick(a);
          const bv = pick(b);
          const cmp = typeof av === 'string' ? av.localeCompare(bv, 'ar') : av - bv;
          return sort.dir === 'asc' ? cmp : -cmp;
        });
      }
    }
    return result;
  }, [scoped, search, status, sortBy, sort]);

  // ---- selection ----
  const toggleSelect = (service, event) => {
    const id = String(service._id);
    setSelected((current) => {
      const next = new Set(current);
      // Shift-click selects the range since the last click
      if (event?.shiftKey && lastClicked.current) {
        const ids = filtered.map((s) => String(s._id));
        const from = ids.indexOf(lastClicked.current);
        const to = ids.indexOf(id);
        if (from !== -1 && to !== -1) {
          for (const rangeId of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) {
            next.add(rangeId);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastClicked.current = id;
  };

  const toggleAll = (checked) =>
    setSelected(checked ? new Set(filtered.map((s) => String(s._id))) : new Set());

  // ---- mutations ----
  const toggleField = async (service, field) => {
    try {
      const { data } = await api.patch(`/admin/services/${service._id}/${field}`);
      services.patchItem(data._id, data);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر تحديث المنتج'));
    }
  };

  const handleDelete = async (service) => {
    const ok = await confirm({
      title: `حذف «${service.title}»؟`,
      body: service.imageKey
        ? 'سيُحذف المنتج نهائياً، وكذلك صورته من التخزين إن لم تكن مستخدمة في مكان آخر. لا يمكن التراجع.'
        : 'سيُحذف المنتج نهائياً. لا يمكن التراجع.',
      confirmLabel: 'حذف نهائي',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/admin/services/${service._id}`);
      services.removeItem(service._id);
      toast.success('تم حذف المنتج');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حذف المنتج'));
    }
  };

  /* Bulk actions run sequentially against the existing per-item endpoints.
     No dedicated bulk endpoint is used here so nothing new can go wrong on
     the server; partial failures are counted and reported honestly rather
     than swallowed. */
  const runBulk = async (label, fn, { successMessage }) => {
    const ids = [...selected];
    setBusy(true);
    let done = 0;
    const failed = [];
    for (const id of ids) {
      const service = list.find((s) => String(s._id) === id);
      if (!service) continue;
      try {
        await fn(service);
        done += 1;
      } catch {
        failed.push(service.title);
      }
    }
    setBusy(false);
    setSelected(new Set());
    await services.reload();

    if (failed.length === 0) toast.success(`${successMessage} (${done})`);
    else if (done === 0) toast.error(`فشل ${label} — ${failed.slice(0, 3).join('، ')}`);
    else toast.error(`${successMessage} (${done}) · فشل ${failed.length}: ${failed.slice(0, 3).join('، ')}`);
  };

  const setAvailability = (service, wanted) =>
    service.available === wanted
      ? Promise.resolve()
      : api.patch(`/admin/services/${service._id}/availability`);

  const setFeatured = (service, wanted) =>
    service.featured === wanted ? Promise.resolve() : api.patch(`/admin/services/${service._id}/featured`);

  const bulkActions = [
    {
      label: 'تفعيل',
      onClick: () => runBulk('التفعيل', (s) => setAvailability(s, true), { successMessage: 'تم التفعيل' }),
    },
    {
      label: 'إيقاف',
      onClick: () => runBulk('الإيقاف', (s) => setAvailability(s, false), { successMessage: 'تم الإيقاف' }),
    },
    {
      label: 'تمييز',
      onClick: () => runBulk('التمييز', (s) => setFeatured(s, true), { successMessage: 'تم التمييز' }),
    },
    {
      label: 'إزالة التمييز',
      onClick: () =>
        runBulk('إزالة التمييز', (s) => setFeatured(s, false), { successMessage: 'أُزيل التمييز' }),
    },
    {
      label: 'حذف',
      tone: 'danger',
      confirm: {
        title: `حذف ${selected.size} منتج نهائياً؟`,
        body: 'لا يمكن التراجع عن هذا الإجراء. اكتب «حذف» للتأكيد.',
        requireText: 'حذف',
      },
      onClick: () =>
        runBulk('الحذف', (s) => api.delete(`/admin/services/${s._id}`), { successMessage: 'تم الحذف' }),
    },
  ];

  // ---- filter chips ----
  const chips = [];
  if (search) chips.push({ key: 'q', label: `بحث: ${search}`, onClear: () => setParam('q', '') });
  if (status) {
    chips.push({
      key: 'status',
      label: STATUS_FILTERS.find((f) => f.value === status)?.label || status,
      onClear: () => setParamsBulk({ status: '', issue: '' }),
    });
  }

  const editingService = editing && editing !== 'new' ? list.find((s) => String(s._id) === editing) : null;
  const viewMode = prefs.servicesView || 'grid';
  const atProductLevel = Boolean(category || showingOrphans);

  if (services.loading && !services.data) return <Loader />;
  if (services.error) return <p className="alert-error">{services.error}</p>;

  return (
    <div>
      <PageHeader
        title="المنتجات"
        subtitle="تصفّح الكتالوج كما يراه العميل: القسم ← التصنيف ← المنتجات"
        stats={[
          { label: 'منتج', value: list.length },
          { label: 'تصنيف', value: cats.length },
          ...(orphans.length ? [{ label: 'بلا تصنيف', value: orphans.length, tone: 'warn' }] : []),
        ]}
        actions={
          <button type="button" className="btn-primary" onClick={() => setParam('edit', 'new')}>
            + منتج جديد
          </button>
        }
      />

      <CatalogBrowser
        tree={tree}
        section={effectiveSection}
        category={category}
        orphanCount={orphans.length}
        showingOrphans={showingOrphans}
        onSelectSection={(key) => setParamsBulk({ section: key, category: '', view: '' })}
        onSelectCategory={(id) => setParamsBulk({ section: effectiveSection, category: id, view: '' })}
        onShowOrphans={() => setParamsBulk({ section: '', category: '', view: 'orphans' })}
      />

      {/* Search and filters only matter once a product list is on screen */}
      {atProductLevel && (
        <>
          <DataToolbar
            search={search}
            onSearchChange={(value) => setParam('q', value)}
            placeholder="ابحث بالاسم أو الوصف أو الرابط…"
            filters={[
              {
                key: 'status',
                label: 'الحالة',
                value: status,
                options: STATUS_FILTERS,
                onChange: (value) => setParamsBulk({ status: value, issue: '' }),
              },
              {
                key: 'sort',
                label: 'الترتيب',
                value: sortBy,
                options: SORTS,
                onChange: (value) => setParam('sort', value),
              },
            ]}
            viewMode={viewMode}
            onViewModeChange={(mode) => setPref('servicesView', mode)}
          />

          <FilterChips chips={chips} onClearAll={() => setParamsBulk({ q: '', status: '', issue: '' })} />

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Ico name={scoped.length === 0 ? 'emptyProducts' : 'emptySearch'} />}
              title={scoped.length === 0 ? 'لا توجد منتجات هنا بعد' : 'لا توجد نتائج مطابقة'}
              description={
                scoped.length === 0
                  ? 'أضف أول منتج لهذا التصنيف من زر «منتج جديد»'
                  : 'جرّب تغيير البحث أو الفلاتر'
              }
            />
          ) : viewMode === 'grid' ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {filtered.map((service) => (
                <ServiceGridCard
                  key={service._id}
                  service={service}
                  selected={selected.has(String(service._id))}
                  onToggleSelect={toggleSelect}
                  onEdit={(s) => setParam('edit', String(s._id))}
                  onToggleField={toggleField}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          ) : (
            <ServiceTable
              services={filtered}
              selected={selected}
              onToggleSelect={toggleSelect}
              onToggleAll={toggleAll}
              onEdit={(s) => setParam('edit', String(s._id))}
              onToggleField={toggleField}
              onDelete={handleDelete}
              sort={sort}
              onSort={(key) =>
                setSort((current) =>
                  current.key === key
                    ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
                    : { key, dir: 'asc' }
                )
              }
            />
          )}
        </>
      )}

      <BulkBar
        count={selected.size}
        busy={busy}
        onClear={() => setSelected(new Set())}
        actions={bulkActions}
      />

      <ServiceDrawer
        open={Boolean(editing)}
        service={editingService}
        categories={cats}
        defaultCategory={category || ''}
        onClose={() => setParam('edit', '')}
        onSaved={(saved, options) => {
          if (options?.silent) {
            services.patchItem(saved._id, saved);
            return;
          }
          services.reload();
        }}
      />
    </div>
  );
}
