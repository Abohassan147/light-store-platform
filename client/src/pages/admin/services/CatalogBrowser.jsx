import { ChevronLeftIcon, FolderIcon, GridIcon, BoxIcon } from '../../../components/icons';
import { NO_SECTION } from '../../../lib/catalogTree';
import CategoryIcon from '../../../components/CategoryIcon';

/* Section → category drill-down.

   Products used to be one flat list behind a category <select> that never
   showed which section a category belonged to, so finding a product meant
   already knowing where it lived. This walks the same hierarchy the storefront
   homepage uses: pick a section, pick a category, see its products.

   Both levels are URL-driven by the parent (?section=&category=), so a view is
   linkable and the browser Back button steps back up the tree. */

function Crumb({ children, onClick, current = false }) {
  if (current) {
    return <span className="font-bold text-white">{children}</span>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="font-bold text-neutral-500 transition hover:text-gold"
    >
      {children}
    </button>
  );
}

function Separator() {
  // Points from parent to child; in RTL that is leftward
  return <ChevronLeftIcon className="h-3.5 w-3.5 shrink-0 text-neutral-700" />;
}

function Tile({ icon, title, subtitle, count, onClick, tone = 'default' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex items-center gap-3 rounded-xl border p-4 text-start transition ${
        tone === 'muted'
          ? 'border-white/5 bg-white/[0.02] hover:border-white/20'
          : 'border-white/10 bg-card hover:border-gold/40 hover:shadow-gold'
      }`}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gold/15 bg-gold/5 text-gold">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold text-white">{title}</span>
        {subtitle && <span className="block truncate text-xs text-neutral-500">{subtitle}</span>}
      </span>
      <span className="shrink-0 text-end">
        <span
          className={`block text-lg font-black ${count > 0 ? 'text-gold' : 'text-neutral-700'}`}
          dir="ltr"
        >
          {count}
        </span>
        <span className="block text-[10px] text-neutral-600">منتج</span>
      </span>
    </button>
  );
}

export default function CatalogBrowser({
  tree = [],
  section = '',
  category = '',
  orphanCount = 0,
  onSelectSection,
  onSelectCategory,
  onShowOrphans,
  showingOrphans = false,
}) {
  const activeSection = tree.find((s) => s.key === section);
  const activeCategory = activeSection?.categories.find((c) => String(c._id) === String(category));

  const sectionTitle = (entry) => (entry.key === NO_SECTION ? 'بدون قسم' : entry.name);

  const breadcrumb = (
    <nav className="mb-4 flex flex-wrap items-center gap-2 text-sm" aria-label="مسار الكتالوج">
      <Crumb current={!section && !showingOrphans} onClick={() => onSelectSection('')}>
        كل الأقسام
      </Crumb>

      {showingOrphans && (
        <>
          <Separator />
          <Crumb current>منتجات بلا تصنيف</Crumb>
        </>
      )}

      {activeSection && (
        <>
          <Separator />
          <Crumb current={!category} onClick={() => onSelectSection(activeSection.key)}>
            {sectionTitle(activeSection)}
          </Crumb>
        </>
      )}

      {activeCategory && (
        <>
          <Separator />
          <Crumb current>
            <CategoryIcon icon={activeCategory.icon} className="me-1.5 inline-block align-[-0.125em]" />
            {activeCategory.name}
          </Crumb>
        </>
      )}
    </nav>
  );

  // Level 3 — a category is chosen, the parent renders the product list
  if (activeCategory || showingOrphans) return breadcrumb;

  // Level 2 — categories of the chosen section
  if (activeSection) {
    return (
      <>
        {breadcrumb}
        {activeSection.categories.length === 0 ? (
          <p className="alert-info mb-4">لا توجد تصنيفات في هذا القسم بعد</p>
        ) : (
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {activeSection.categories.map((cat) => (
              <Tile
                key={cat._id}
                icon={
                  cat.icon ? <CategoryIcon icon={cat.icon} className="text-lg" /> : <GridIcon />
                }
                title={cat.name}
                subtitle={cat.visible === false ? 'مخفي عن العملاء' : ''}
                count={cat.productCount}
                tone={cat.visible === false ? 'muted' : 'default'}
                onClick={() => onSelectCategory(String(cat._id))}
              />
            ))}
          </div>
        )}
      </>
    );
  }

  // Level 1 — every section
  return (
    <>
      {breadcrumb}
      {tree.length === 0 ? (
        <p className="alert-info mb-4">لا توجد تصنيفات بعد — أنشئ تصنيفاً أولاً من صفحة التصنيفات</p>
      ) : (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tree.map((entry) => (
            <Tile
              key={entry.key}
              icon={entry.key === NO_SECTION ? <BoxIcon /> : <FolderIcon />}
              title={sectionTitle(entry)}
              subtitle={`${entry.categories.length} تصنيف`}
              count={entry.productCount}
              tone={entry.key === NO_SECTION ? 'muted' : 'default'}
              onClick={() => onSelectSection(entry.key)}
            />
          ))}

          {/* Products whose category was deleted would otherwise be
              unreachable from a browser that walks categories only */}
          {orphanCount > 0 && (
            <Tile
              icon={<BoxIcon />}
              title="منتجات بلا تصنيف"
              subtitle="تصنيفها محذوف أو غير محدّد"
              count={orphanCount}
              tone="muted"
              onClick={onShowOrphans}
            />
          )}
        </div>
      )}
    </>
  );
}
