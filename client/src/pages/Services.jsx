import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { servicesSeo, sectionSeo } from '../lib/seo';
import ServiceCard from '../components/ServiceCard';
import EmptyState from '../components/EmptyState';
import { LocaleLink } from '../i18n/LocaleLink';
import {
  parseFilters,
  applyFilters,
  sortServices,
  countByCategory,
  groupCategoriesBySection,
  quoteExcludedCount,
  hasActiveFilters,
  SORT_OPTIONS,
  PRICING_TYPES,
} from '../lib/serviceFilters';
import { SearchIcon, CloseIcon, FilterIcon, LayersIcon } from '../components/icons';
import { currencySymbol } from '../utils/money';
import CategoryIcon from '../components/CategoryIcon';

/* ------------------------------------------------------------------ */
/* Small shared pieces                                                 */
/* ------------------------------------------------------------------ */

function SkeletonCard() {
  // Mirrors the redesigned ServiceCard: title + star row + clamped
  // description + info bar + one action row
  return (
    <div className="animate-pulse overflow-hidden rounded-2xl border border-white/5 bg-card">
      <div className="aspect-[4/3] w-full bg-white/5" />
      <div className="space-y-3 p-6">
        <div className="h-4 w-2/3 rounded bg-white/10" />
        <div className="h-3 w-24 rounded bg-white/10" />
        <div className="h-3 w-full rounded bg-white/5" />
        <div className="h-3 w-3/4 rounded bg-white/5" />
        <div className="h-11 w-full rounded-xl bg-white/5" />
        <div className="h-10 w-full rounded-xl bg-white/5" />
      </div>
    </div>
  );
}

/* Section wrapper inside the filter panel.
   `grow` marks the ONE section that is allowed to absorb the height squeeze
   inside the desktop sidebar (the categories list). Everything else keeps its
   natural height so the price/type/extras controls stay visible without
   scrolling — see the sidebar comment in the page body for why that matters.
   The `lg:` variants only ever apply in the sidebar: the mobile drawer that
   renders the same panel is `lg:hidden`.
   The explicit `min-h` on the grow section is the floor it may shrink to:
   heading + gap + the list's 7rem floor + section padding. It must be an
   explicit value — `min-h-0` lets flex squash the section below its own
   content and the (unclipped) list bleeds under the price section, while the
   default `min-height:auto` measures the list at its FULL height, so the
   section never shrinks at all and the whole card just scrolls instead. */
function FilterSection({ title, children, grow = false }) {
  return (
    <div
      className={`border-b border-white/5 pb-5 last:border-b-0 last:pb-0 ${
        grow ? 'lg:flex lg:min-h-[10.5rem] lg:flex-1 lg:flex-col' : 'lg:shrink-0'
      }`}
    >
      <h3 className="mb-3 text-sm font-extrabold text-white lg:shrink-0">{title}</h3>
      {children}
    </div>
  );
}

function ToggleRow({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1.5 text-sm text-neutral-300 transition hover:text-gold">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-gold"
      />
      {children}
    </label>
  );
}

/* The full filter stack — rendered inside the desktop sidebar AND the
   mobile drawer (same behavior, one implementation). */
function FiltersPanel({ filters, sections, counts, total, patchParams, onReset }) {
  const { t } = useTranslation('services');
  // The filter operates on displayed (presentment-currency) prices, so the
  // heading names THAT currency's symbol — never a hardcoded $.
  const { settings } = useSettings();
  const symbol = currencySymbol(settings.currency);
  // Local price fields so typing doesn't spam the URL — committed debounced
  const [minText, setMinText] = useState(filters.minPrice ?? '');
  const [maxText, setMaxText] = useState(filters.maxPrice ?? '');
  const priceTimer = useRef(null);

  useEffect(() => {
    setMinText(filters.minPrice ?? '');
    setMaxText(filters.maxPrice ?? '');
  }, [filters.minPrice, filters.maxPrice]);

  const commitPrice = (min, max) => {
    clearTimeout(priceTimer.current);
    priceTimer.current = setTimeout(() => {
      patchParams({
        minPrice: min === '' ? null : min,
        maxPrice: max === '' ? null : max,
      });
    }, 450);
  };
  useEffect(() => () => clearTimeout(priceTimer.current), []);

  const invalidRange =
    minText !== '' && maxText !== '' && Number(minText) > Number(maxText);

  return (
    // `min-h-0` here (and only here) lets the panel shrink to the card's cap
    // so the squeeze reaches the grow section; the section's own explicit
    // min-h is what stops it, and past that the card scrolls.
    <div className="space-y-5 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      {/* Two levels, mirroring the homepage: the big storefront sections, and
          the categories that live inside each one. Picking a section shows
          everything under it; picking a category narrows to that category. */}
      <FilterSection title={t('filters.sectionsTitle')} grow>
        {/* In the drawer the list is capped at a fixed height; in the sidebar it
            instead takes whatever height the viewport leaves over (floor 7rem)
            so the sections below it are never pushed off-screen. */}
        <ul className="max-h-96 space-y-1 overflow-y-auto pe-1 lg:max-h-none lg:min-h-[7rem] lg:flex-1">
          <li>
            <button
              type="button"
              onClick={() => patchParams({ section: null, category: null })}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-bold transition ${
                !filters.category && !filters.section
                  ? 'bg-gold/10 text-gold ring-1 ring-gold/30'
                  : 'text-neutral-300 hover:bg-white/[0.04] hover:text-gold'
              }`}
            >
              <span className="flex items-center gap-2">
                <LayersIcon className="h-4 w-4" />
                {t('filters.allServices')}
              </span>
              <span className="text-xs text-neutral-500">{total}</span>
            </button>
          </li>

          {sections.map(({ section, display, categories: inSection }) => {
            const sectionActive = filters.section === section;
            const sectionTotal = inSection.reduce((n, c) => n + (counts[c.slug] || 0), 0);
            return (
              <li key={section || '__none'}>
                {section ? (
                  <button
                    type="button"
                    onClick={() =>
                      patchParams({ section: sectionActive ? null : section, category: null })
                    }
                    aria-pressed={sectionActive}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-black transition ${
                      sectionActive
                        ? 'bg-gold/15 text-gold ring-1 ring-gold/40'
                        : 'text-white hover:bg-white/[0.05] hover:text-gold'
                    }`}
                  >
                    <span className="truncate">{display}</span>
                    <span className="shrink-0 text-xs font-bold text-neutral-500">
                      {sectionTotal}
                    </span>
                  </button>
                ) : (
                  <p className="px-3 pt-2 text-[11px] font-bold text-neutral-600">
                    {t('filters.otherCategories')}
                  </p>
                )}

                <ul className={section ? 'mt-0.5 space-y-0.5 border-e border-white/5 pe-2' : 'space-y-0.5'}>
                  {inSection.map((cat) => {
                    const active = filters.category === cat.slug;
                    return (
                      <li key={cat._id}>
                        <button
                          type="button"
                          onClick={() =>
                            patchParams({
                              category: active ? null : cat.slug,
                              section: null,
                            })
                          }
                          aria-pressed={active}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-[13px] font-bold transition ${
                            active
                              ? 'bg-gold/10 text-gold ring-1 ring-gold/30'
                              : 'text-neutral-400 hover:bg-white/[0.04] hover:text-gold'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <CategoryIcon icon={cat.icon} className="shrink-0" />
                            <span className="truncate">{cat.name}</span>
                          </span>
                          <span className="shrink-0 text-xs text-neutral-600">
                            {counts[cat.slug] || 0}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      </FilterSection>

      <FilterSection title={t('filters.priceTitle', { symbol })}>
        <div className="flex items-center gap-2" dir="ltr">
          <input
            type="number"
            inputMode="decimal"
            min="0"
            placeholder={t('filters.priceMinPlaceholder')}
            aria-label={t('filters.priceMinAria')}
            value={minText}
            onChange={(e) => {
              setMinText(e.target.value);
              commitPrice(e.target.value, maxText);
            }}
            className="input !px-3 !py-2 text-center text-sm"
          />
          <span className="text-neutral-600">—</span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            placeholder={t('filters.priceMaxPlaceholder')}
            aria-label={t('filters.priceMaxAria')}
            value={maxText}
            onChange={(e) => {
              setMaxText(e.target.value);
              commitPrice(minText, e.target.value);
            }}
            className="input !px-3 !py-2 text-center text-sm"
          />
        </div>
        {invalidRange && (
          <p className="mt-2 text-xs text-amber-400">
            {t('filters.invertedRange')}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">
          {t('filters.priceNote')}
        </p>
      </FilterSection>

      <FilterSection title={t('filters.pricingTypeTitle')}>
        <div className="space-y-0.5">
          {PRICING_TYPES.map((opt) => (
            <label
              key={opt.value || 'all'}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1.5 text-sm text-neutral-300 transition hover:text-gold"
            >
              <input
                type="radio"
                name="pricingType"
                checked={filters.pricingType === opt.value}
                onChange={() => patchParams({ pricingType: opt.value || null })}
                className="h-4 w-4 shrink-0 accent-gold"
              />
              {t(opt.labelKey)}
            </label>
          ))}
        </div>
      </FilterSection>

      <FilterSection title={t('filters.extrasTitle')}>
        <ToggleRow checked={filters.deals} onChange={(v) => patchParams({ deals: v ? '1' : null })}>
          {t('filters.dealsNow')}
        </ToggleRow>
        <ToggleRow
          checked={filters.featured}
          onChange={(v) => patchParams({ featured: v ? '1' : null })}
        >
          {t('filters.featured')}
        </ToggleRow>
        <ToggleRow
          checked={filters.availableOnly}
          onChange={(v) => patchParams({ available: v ? '1' : null })}
        >
          {t('filters.availableOnly')}
        </ToggleRow>
      </FilterSection>

      <button
        type="button"
        onClick={onReset}
        disabled={!hasActiveFilters(filters)}
        className="btn-outline w-full !py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-30 lg:shrink-0"
      >
        {t('filters.reset')}
      </button>
    </div>
  );
}

/* Active-filter chips above the results */
function FilterChips({ filters, categories, patchParams, onReset }) {
  const { t } = useTranslation('services');
  const { settings } = useSettings();
  // Price filtering runs on the displayed (presentment-currency) prices, so
  // the chip carries that currency's symbol — not a hardcoded $.
  const symbol = currencySymbol(settings.currency);
  const chips = [];
  const push = (key, label, clears) => chips.push({ key, label, clears });

  if (filters.q) push('q', t('filters.chipSearch', { query: filters.q }), { q: null });
  if (filters.section) {
    // Chip shows the localized display name; the filter key stays Arabic
    const sectionDisplay =
      categories.find((c) => c.group === filters.section)?.groupDisplay || filters.section;
    push('section', sectionDisplay, { section: null });
  }
  if (filters.category) {
    const cat = categories.find((c) => c.slug === filters.category);
    push(
      'category',
      cat ? (
        <span className="inline-flex items-center gap-1.5">
          <CategoryIcon icon={cat.icon} />
          {cat.name}
        </span>
      ) : (
        filters.category
      ),
      { category: null }
    );
  }
  if (filters.minPrice !== null || filters.maxPrice !== null) {
    const label =
      filters.minPrice !== null && filters.maxPrice !== null
        ? t('filters.chipPriceBetween', {
            min: `${symbol}${filters.minPrice}`,
            max: `${symbol}${filters.maxPrice}`,
          })
        : filters.minPrice !== null
          ? t('filters.chipPriceFrom', { min: `${symbol}${filters.minPrice}` })
          : t('filters.chipPriceUpTo', { max: `${symbol}${filters.maxPrice}` });
    push('price', label, { minPrice: null, maxPrice: null });
  }
  if (filters.pricingType) {
    const pricingKey = PRICING_TYPES.find((p) => p.value === filters.pricingType)?.labelKey;
    push('pricingType', pricingKey ? t(pricingKey) : undefined, { pricingType: null });
  }
  if (filters.deals) push('deals', t('filters.chipDeals'), { deals: null });
  if (filters.featured) push('featured', t('filters.featured'), { featured: null });
  if (filters.availableOnly) push('available', t('filters.chipAvailable'), { available: null });

  if (!chips.length) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          onClick={() => patchParams(chip.clears)}
          className="group inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-gold/10 px-3 py-1.5 text-xs font-bold text-gold transition hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-300"
        >
          {chip.label}
          <CloseIcon className="h-3 w-3 opacity-60 transition group-hover:opacity-100" />
        </button>
      ))}
      <button
        type="button"
        onClick={onReset}
        className="text-xs font-bold text-neutral-500 underline-offset-4 transition hover:text-red-300 hover:underline"
      >
        {t('filters.clearAll')}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Services() {
  const { t } = useTranslation('services');
  const { settings } = useSettings();
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [homeGroups, setHomeGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);

  // Debounced search box (URL is the source of truth; typing syncs after a pause)
  const [searchText, setSearchText] = useState(filters.q);
  const searchTimer = useRef(null);
  useEffect(() => setSearchText(filters.q), [filters.q]);
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  useEffect(() => {
    Promise.all([
      api.get('/services'),
      api.get('/categories'),
      // Section records carry the admin-entered preview text for
      // ?section= links; missing them only degrades the SPA <head>
      api.get('/home-groups').catch(() => ({ data: [] })),
    ])
      .then(([servicesRes, categoriesRes, groupsRes]) => {
        setServices(Array.isArray(servicesRes.data) ? servicesRes.data : []);
        setCategories(Array.isArray(categoriesRes.data) ? categoriesRes.data : []);
        setHomeGroups(Array.isArray(groupsRes.data) ? groupsRes.data : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Lock body scroll + close on Escape while the mobile filter drawer is open
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  /* Applies a partial param patch; null/empty removes the key. `replace`
     is used for continuous input (typing) so history stays clean, while
     discrete choices push entries → browser back/forward walks filters. */
  const patchParams = (patch, { replace = false } = {}) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSearchParams(next, { replace });
  };

  const resetFilters = () => {
    const next = new URLSearchParams();
    if (filters.sort !== 'recommended') next.set('sort', filters.sort);
    setSearchParams(next);
  };

  const onSearchInput = (value) => {
    setSearchText(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(
      () => patchParams({ q: value.trim() || null }, { replace: true }),
      350
    );
  };

  const counts = useMemo(() => countByCategory(services), [services]);
  const sections = useMemo(() => groupCategoriesBySection(categories), [categories]);
  // A service only carries its own category, so selecting a section is
  // resolved here into the slugs that belong to it
  const sectionSlugs = useMemo(
    () =>
      filters.section
        ? categories.filter((c) => c.group === filters.section).map((c) => c.slug)
        : [],
    [categories, filters.section]
  );
  const filtered = useMemo(
    () => sortServices(applyFilters(services, filters, { sectionSlugs }), filters.sort),
    [services, filters, sectionSlugs]
  );
  const hiddenQuotes = useMemo(
    () => quoteExcludedCount(services, filters, { sectionSlugs }),
    [services, filters, sectionSlugs]
  );
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.q) n += 1;
    if (filters.section) n += 1;
    if (filters.category) n += 1;
    if (filters.minPrice !== null || filters.maxPrice !== null) n += 1;
    if (filters.pricingType) n += 1;
    if (filters.deals) n += 1;
    if (filters.featured) n += 1;
    if (filters.availableOnly) n += 1;
    return n;
  }, [filters]);

  const activeCategoryName =
    categories.find((c) => c.slug === filters.category)?.name ||
    (filters.section
      ? categories.find((c) => c.group === filters.section)?.groupDisplay || filters.section
      : '');

  /* Head for the current view: a section filter is a shareable page of its
     own — mirror the server-injected head (seoRender) on SPA navigation.
     The group record may not exist (name typed on categories only); the
     builder then falls back to text generated from the name. */
  const seo = useMemo(() => {
    if (!filters.section) return servicesSeo({ settings });
    const group = homeGroups.find((g) => g.name === filters.section);
    const inSection = categories.filter((c) => c.group === filters.section);
    return sectionSeo(group || { name: filters.section }, {
      settings,
      key: filters.section,
      categories: inSection,
    });
  }, [filters.section, homeGroups, categories, settings]);

  const filtersPanel = (
    <FiltersPanel
      filters={filters}
      sections={sections}
      counts={counts}
      total={services.length}
      patchParams={patchParams}
      onReset={resetFilters}
    />
  );

  return (
    <div className="relative">
      <Seo seo={seo} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-10">
        {/* Header */}
        <div className="mb-8 text-center">
          <p className="section-kicker justify-center">{t('page.kicker')}</p>
          <h1 className="text-3xl font-black text-white sm:text-4xl">
            <Trans t={t} i18nKey="page.title" components={[<span className="gold-text" />]} />
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-neutral-400">
            {t('page.subtitle')}
          </p>
        </div>

        {/* Search */}
        <div className="relative mx-auto mb-8 max-w-2xl">
          <input
            type="search"
            value={searchText}
            onChange={(e) => onSearchInput(e.target.value)}
            placeholder={t('page.searchPlaceholder')}
            aria-label={t('page.searchAria')}
            className="input rounded-2xl py-3.5 pe-12 ps-11"
          />
          <SearchIcon className="absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gold/60" />
          {searchText && (
            <button
              type="button"
              onClick={() => {
                clearTimeout(searchTimer.current);
                setSearchText('');
                patchParams({ q: null }, { replace: true });
              }}
              className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-neutral-500 transition hover:bg-white/5 hover:text-gold"
              aria-label={t('page.clearSearch')}
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Two-column catalogue: sticky filter sidebar (inline-start = right
            in RTL) + results. On mobile the sidebar becomes a bottom drawer. */}
        <div className="lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start lg:gap-8">
          {/* Desktop sidebar */}
          {/* The panel is taller than the viewport on most laptops. A plain
              sticky box pins its top at `top-32` and parks the bottom of the
              panel (price range, pricing type, extras, reset) permanently
              below the fold — it only came back into view once the page was
              scrolled all the way down and the sticky element unpinned at the
              end of the grid. So the card is capped at the visible height and
              the squeeze is absorbed inside it: the heading and the lower
              sections keep their place, the categories list scrolls.
              `overflow-y-auto` on the card is the backstop for very short
              windows, where even the 7rem list floor no longer fits. */}
          <aside className="hidden lg:sticky lg:top-32 lg:block" aria-label={t('filters.ariaPanel')}>
            <div className="card flex max-h-[calc(100vh-9rem)] flex-col overflow-y-auto !p-5">
              <div className="mb-4 flex shrink-0 items-center gap-2 border-b border-white/5 pb-4">
                <FilterIcon className="h-4 w-4 text-gold" />
                <h2 className="text-sm font-extrabold text-white">{t('filters.panelTitle')}</h2>
                {activeFilterCount > 0 && (
                  <span className="ms-auto rounded-full bg-gold/15 px-2 py-0.5 text-xs font-black text-gold">
                    {activeFilterCount}
                  </span>
                )}
              </div>
              {filtersPanel}
            </div>
          </aside>

          {/* Results column */}
          <div className="min-w-0">
            {/* Toolbar: count + mobile filter button + sort */}
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <p className="text-sm text-neutral-400" aria-live="polite">
                {loading ? (
                  t('page.loading')
                ) : (
                  <>
                    <span className="font-black text-gold">{filtered.length}</span>{' '}
                    {t('page.resultsUnit', { count: filtered.length })}
                    {activeCategoryName && (
                      <>
                        {' '}
                        {t('page.resultsIn')}{' '}
                        <span className="font-bold text-neutral-200">{activeCategoryName}</span>
                      </>
                    )}
                  </>
                )}
              </p>
              <div className="ms-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold lg:hidden"
                >
                  <FilterIcon className="h-4 w-4" />
                  {t('filters.open')}
                  {activeFilterCount > 0 && (
                    <span className="rounded-full bg-gold px-1.5 text-xs font-black text-night">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
                <label className="sr-only" htmlFor="services-sort">
                  {t('filters.sortResultsLabel')}
                </label>
                <select
                  id="services-sort"
                  value={filters.sort}
                  onChange={(e) =>
                    patchParams({ sort: e.target.value === 'recommended' ? null : e.target.value })
                  }
                  className="input !w-auto !py-2 text-sm"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Active filter chips */}
            <div className="mb-5 empty:hidden">
              <FilterChips
                filters={filters}
                categories={categories}
                patchParams={patchParams}
                onReset={resetFilters}
              />
            </div>

            {/* Quote-services hint when a price range hides them */}
            {!loading && hiddenQuotes > 0 && (
              <p className="mb-4 rounded-xl border border-white/10 bg-card/50 px-4 py-2.5 text-xs text-neutral-400">
                {t('page.hiddenQuotes', { count: hiddenQuotes })}
                <button
                  type="button"
                  onClick={() => patchParams({ minPrice: null, maxPrice: null })}
                  className="ms-1 font-bold text-gold hover:text-gold-light"
                >
                  {t('page.hiddenQuotesAction')}
                </button>
              </p>
            )}

            {loading ? (
              <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }, (_, i) => (
                  <SkeletonCard key={i} />
                ))}
              </div>
            ) : filtered.length > 0 ? (
              <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
                {filtered.map((service) => (
                  <ServiceCard key={service._id} service={service} />
                ))}
              </div>
            ) : (
              <EmptyState
                icon="🔍"
                title={t('page.emptyTitle')}
                description={t('page.emptyDescription')}
                action={
                  hasActiveFilters(filters) ? (
                    <button type="button" onClick={resetFilters} className="btn-outline px-6 py-2 text-sm">
                      {t('filters.reset')}
                    </button>
                  ) : (
                    <LocaleLink to="/contact" className="btn-outline px-6 py-2 text-sm">
                      {t('page.contactUs')}
                    </LocaleLink>
                  )
                }
              />
            )}
          </div>
        </div>
      </div>

      {/* Mobile filter drawer (bottom sheet) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t('filters.ariaPanel')}>
          <button
            type="button"
            aria-label={t('filters.ariaClose')}
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-night/70 backdrop-blur-sm"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-gold/20 bg-coal p-5 pb-8 shadow-gold motion-safe:animate-fade-in">
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/15" />
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
                <FilterIcon className="h-4 w-4 text-gold" />
                {t('filters.panelTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-full p-1.5 text-neutral-400 transition hover:bg-white/5 hover:text-gold"
                aria-label={t('filters.close')}
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>
            {filtersPanel}
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="btn-gold mt-5 w-full !py-3 text-sm"
            >
              {t('filters.showResults', { count: filtered.length })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
