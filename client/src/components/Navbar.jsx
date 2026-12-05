import { useState, useRef, useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { LocaleLink, LocaleNavLink, useLocaleNavigate } from '../i18n/LocaleLink';
import { useSettings } from '../context/SettingsContext';
import { useUser } from '../context/UserContext';
import { useCart } from '../context/CartContext';
import useRailScroll from './home/useRailScroll';
import { groupCategoriesBySection } from '../lib/serviceFilters';
import CategoryIcon from './CategoryIcon';
import { userAvatarUrl } from '../lib/avatar';
import {
  MenuIcon,
  CloseIcon,
  SearchIcon,
  LayersIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDownIcon,
} from './icons';

const links = [
  { to: '/', label: 'nav.home' },
  { to: '/services', label: 'nav.services' },
  { to: '/portfolio', label: 'nav.portfolio' },
  { to: '/contact', label: 'nav.contact' },
];

function UserMenu() {
  const { t } = useTranslation('common');
  const { user, logout } = useUser();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 rounded-xl border border-gold/30 px-2.5 py-1.5 transition hover:bg-gold/10"
      >
        <img src={userAvatarUrl(user)} alt="" className="h-7 w-7 rounded-full" />
        <span className="max-w-28 truncate text-sm font-bold text-gold">
          {user.globalName || user.username}
        </span>
      </button>
      {open && (
        <div className="absolute start-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-xl border border-white/10 bg-coal shadow-gold">
          {user.isAdmin && (
            <Link
              to="/admin"
              onClick={() => setOpen(false)}
              className="block border-b border-white/5 bg-gold/5 px-4 py-2.5 text-sm font-bold text-gold transition hover:bg-gold/15"
            >
              ⚙ {t('nav.adminPanel')}
            </Link>
          )}
          <LocaleLink
            to="/account"
            onClick={() => setOpen(false)}
            className="block px-4 py-2.5 text-sm text-neutral-300 transition hover:bg-gold/10 hover:text-gold"
          >
            {t('nav.myAccount')}
          </LocaleLink>
          <LocaleLink
            to="/account/orders"
            onClick={() => setOpen(false)}
            className="block px-4 py-2.5 text-sm text-neutral-300 transition hover:bg-gold/10 hover:text-gold"
          >
            {t('nav.myOrders')}
          </LocaleLink>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              logout();
            }}
            className="block w-full px-4 py-2.5 text-start text-sm text-red-400 transition hover:bg-red-500/10"
          >
            {t('nav.logout')}
          </button>
        </div>
      )}
    </div>
  );
}

/* Admin-uploaded animated logo (settings.logoGifUrl, served from S3).
   No logo configured or the URL fails to load → the original ✦ CSS tile. */
function BrandLogo({ logoGifUrl }) {
  const { t } = useTranslation('common');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false); // a newly saved URL gets a fresh chance
  }, [logoGifUrl]);

  if (!logoGifUrl || failed) {
    return (
      <span className="icon-tile h-9 w-9 rounded-xl text-base font-black transition group-hover:border-gold/40 group-hover:shadow-gold">
        ✦
      </span>
    );
  }
  return (
    <img
      src={logoGifUrl}
      alt={t('brand.logoAlt')}
      width="44"
      height="44"
      onError={() => setFailed(true)}
      className="h-9 w-9 shrink-0 rounded-xl object-contain transition group-hover:drop-shadow-[0_0_10px_rgba(212,175,55,0.45)] sm:h-11 sm:w-11"
    />
  );
}

/* Search box → /services?q=... (the services page owns filtering) */
function SearchBox({ className = '', onSubmitted }) {
  const { t } = useTranslation('common');
  const navigate = useLocaleNavigate();
  const [searchParams] = useSearchParams();
  const [term, setTerm] = useState(searchParams.get('q') || '');

  const submit = (e) => {
    e.preventDefault();
    const q = term.trim();
    navigate(q ? `/services?q=${encodeURIComponent(q)}` : '/services');
    onSubmitted?.();
  };

  return (
    <form onSubmit={submit} role="search" className={`relative ${className}`}>
      <input
        type="search"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder={t('search.placeholder')}
        aria-label={t('search.label')}
        className="w-full rounded-xl border border-white/10 bg-coal py-2.5 pe-4 ps-10 text-sm text-neutral-200 placeholder-neutral-500 outline-none transition focus:border-gold/50 focus:shadow-gold"
      />
      <button
        type="submit"
        aria-label={t('search.submit')}
        className="absolute start-3 top-1/2 -translate-y-1/2 text-gold/60 transition hover:text-gold"
      >
        <SearchIcon className="h-4 w-4" />
      </button>
    </form>
  );
}

/* Store navigation strip under the header — the same two levels as the
   homepage: the big SECTIONS come first, and each one opens a menu of the
   categories inside it. Categories that belong to no section stay as plain
   links so nothing is ever unreachable. Everything comes from
   /api/categories (hidden categories never reach that endpoint), the row
   never wraps, and overflow scrolls with drag/arrows. */
const NAV_ARROW =
  'absolute top-1/2 z-10 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-night/95 text-neutral-400 shadow-lg transition hover:border-gold/40 hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 sm:flex';

function CategoryBar() {
  const { t } = useTranslation('common');
  const [categories, setCategories] = useState([]);
  // { name, right } — the menu is rendered OUTSIDE the scrolling rail (which
  // clips it, since overflow-x:auto forces overflow-y to auto as well) and
  // positioned against the nav's right edge from the button's measured rect.
  const [openMenu, setOpenMenu] = useState(null);
  const location = useLocation();
  const rail = useRailScroll();
  const navRef = useRef(null);
  const openSection = openMenu?.name || null;

  const toggleMenu = (name, e) => {
    if (openSection === name) {
      setOpenMenu(null);
      return;
    }
    const btn = e.currentTarget.getBoundingClientRect();
    const nav = navRef.current.getBoundingClientRect();
    const MENU_WIDTH = 224;
    // Keep the panel inside the nav on narrow screens
    const right = Math.min(
      Math.max(nav.right - btn.right, 8),
      Math.max(nav.width - MENU_WIDTH - 8, 8)
    );
    setOpenMenu({ name, right });
  };

  useEffect(() => {
    let alive = true;
    api
      .get('/categories')
      .then(({ data }) => {
        if (alive && Array.isArray(data)) setCategories(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Close the open menu on outside click, Escape, and on navigation
  useEffect(() => {
    const onDown = (e) => {
      if (navRef.current && !navRef.current.contains(e.target)) setOpenMenu(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  useEffect(() => setOpenMenu(null), [location.pathname, location.search]);

  if (!categories.length) return null;

  const onServices =
    location.pathname === '/services' || location.pathname === '/en/services';
  const params = new URLSearchParams(location.search);
  const activeSlug = onServices ? params.get('category') || '' : null;
  const activeSection = onServices ? params.get('section') || '' : null;

  const sections = groupCategoriesBySection(categories);
  const realSections = sections.filter((s) => s.section);
  const loose = sections.find((s) => !s.section)?.categories || [];

  const itemClass = (isActive) =>
    `flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold/60 ${
      isActive ? 'border-gold text-gold' : 'border-transparent text-neutral-400 hover:text-gold'
    }`;

  return (
    <nav
      ref={navRef}
      aria-label={t('categoryBar.label')}
      className="relative border-t border-white/5 bg-night/60"
    >
      <div
        ref={rail.railRef}
        {...rail.railHandlers}
        onScroll={(e) => {
          rail.railHandlers.onScroll?.(e);
          // The panel is anchored to a measured position — scrolling the rail
          // would leave it pointing at the wrong section
          if (openSection) setOpenMenu(null);
        }}
        className="container-page scrollbar-none flex items-center gap-1 overflow-x-auto select-none"
      >
        <LocaleLink
          to="/services"
          aria-current={activeSlug === '' && activeSection === '' ? 'page' : undefined}
          className={itemClass(activeSlug === '' && activeSection === '')}
        >
          <LayersIcon className="h-3.5 w-3.5" />
          {t('categoryBar.all')}
        </LocaleLink>

        {realSections.map(({ section, display, categories: inSection }) => {
          const isOpen = openSection === section;
          // A section reads as active for its own page and for any category inside it
          const isActive =
            activeSection === section || inSection.some((c) => c.slug === activeSlug);
          return (
            <button
              key={section}
              type="button"
              onClick={(e) => toggleMenu(section, e)}
              aria-expanded={isOpen}
              aria-haspopup="true"
              className={itemClass(isActive)}
            >
              {display}
              <ChevronDownIcon
                className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
              />
            </button>
          );
        })}

        {/* Categories with no section — never hidden behind a menu */}
        {loose.map((cat) => (
          <LocaleLink
            key={cat._id}
            to={`/services?category=${cat.slug}`}
            aria-current={activeSlug === cat.slug ? 'page' : undefined}
            className={itemClass(activeSlug === cat.slug)}
          >
            <CategoryIcon icon={cat.icon} className="text-sm leading-none" />
            {cat.name}
          </LocaleLink>
        ))}
      </div>

      {/* The open section's menu — a sibling of the rail so the rail's
          overflow can never clip it, anchored to the button's measured x. */}
      {openMenu && (
        <div
          style={{ right: openMenu.right }}
          className="absolute top-full z-50 mt-0.5 w-56 overflow-hidden rounded-xl border border-white/10 bg-coal shadow-gold motion-safe:animate-fade-in"
        >
          <LocaleLink
            to={`/services?section=${encodeURIComponent(openMenu.name)}`}
            className="block border-b border-white/5 bg-gold/5 px-4 py-2.5 text-xs font-black text-gold transition hover:bg-gold/15"
          >
            {t('categoryBar.allInSection', {
              section: sections.find((s) => s.section === openMenu.name)?.display || openMenu.name,
            })}
          </LocaleLink>
          {(sections.find((s) => s.section === openMenu.name)?.categories || []).map((cat) => (
            <LocaleLink
              key={cat._id}
              to={`/services?category=${cat.slug}`}
              aria-current={activeSlug === cat.slug ? 'page' : undefined}
              className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold transition hover:bg-gold/10 hover:text-gold ${
                activeSlug === cat.slug ? 'text-gold' : 'text-neutral-300'
              }`}
            >
              <CategoryIcon icon={cat.icon} className="text-sm leading-none" />
              {cat.name}
            </LocaleLink>
          ))}
        </div>
      )}

      {/* Overflow affordances — gradient hints + arrows, only on the side
          that actually has more categories. RTL: back = right, forward = left. */}
      {rail.canBack && (
        <>
          <div className="pointer-events-none absolute inset-y-0 start-0 w-10 from-night to-transparent rtl:bg-gradient-to-l ltr:bg-gradient-to-r" />
          <button
            type="button"
            onClick={() => rail.scrollByDir('back')}
            aria-label={t('categoryBar.prev')}
            className={`${NAV_ARROW} start-1`}
          >
            <ChevronRightIcon className="h-3.5 w-3.5 ltr:rotate-180" />
          </button>
        </>
      )}
      {rail.canForward && (
        <>
          <div className="pointer-events-none absolute inset-y-0 end-0 w-10 from-night to-transparent rtl:bg-gradient-to-r ltr:bg-gradient-to-l" />
          <button
            type="button"
            onClick={() => rail.scrollByDir('forward')}
            aria-label={t('categoryBar.more')}
            className={`${NAV_ARROW} end-1`}
          >
            <ChevronLeftIcon className="h-3.5 w-3.5 ltr:rotate-180" />
          </button>
        </>
      )}
    </nav>
  );
}

/* Language toggle: the /en URL prefix IS the language state (App.jsx renders
   the same storefront tree under both parents), so switching is a plain
   route change that keeps the current page, query and hash. */
function LanguageToggle({ className = '', onNavigated }) {
  const location = useLocation();
  const navigate = useNavigate();
  const isEn = location.pathname === '/en' || location.pathname.startsWith('/en/');
  const toggle = () => {
    const { pathname, search, hash } = location;
    const next = isEn
      ? pathname.replace(/^\/en(?=\/|$)/, '') || '/'
      : pathname === '/'
        ? '/en'
        : `/en${pathname}`;
    navigate(next + search + hash);
    onNavigated?.();
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isEn ? 'التبديل إلى العربية' : 'Switch to English'}
      className={`rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold ${className}`}
    >
      {isEn ? 'عربي' : 'EN'}
    </button>
  );
}

/* Presentment-currency switcher. Hidden while the store serves a single
   currency, so the navbar is unchanged for a USD-only configuration.
   Switching persists the choice and reloads (see SettingsContext). */
const CURRENCY_LABELS = { usd: '$ USD', eur: '€ EUR', ils: '₪ ILS', aed: 'AED د.إ', sar: 'SAR ر.س', gbp: '£ GBP' };

function CurrencySwitcher({ className = '' }) {
  const { t } = useTranslation('common');
  const { settings, setCurrency } = useSettings();
  const list = settings.currencies || [];
  if (list.length < 2) return null;
  return (
    <select
      value={list.includes(settings.currency) ? settings.currency : list[0]}
      onChange={(e) => setCurrency(e.target.value)}
      aria-label={t('currency.label')}
      dir="ltr"
      className={`cursor-pointer rounded-xl border border-white/10 bg-night px-2 py-2 text-xs font-bold text-neutral-300 outline-none transition hover:border-gold/40 hover:text-gold focus:border-gold/50 ${className}`}
    >
      {list.map((c) => (
        <option key={c} value={c}>
          {CURRENCY_LABELS[c] || c.toUpperCase()}
        </option>
      ))}
    </select>
  );
}

/* Cart entry point. Shown to visitors too — a cart can be built without a
   session; only pricing and checkout need one. */
function CartBadge() {
  const { t } = useTranslation('common');
  const { count } = useCart();
  return (
    <LocaleLink
      to="/cart"
      aria-label={count > 0 ? t('cartBadge.withCount', { count }) : t('cartBadge.label')}
      className="relative flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold"
    >
      🛒
      {count > 0 && (
        <span
          className="absolute -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-gold px-1 text-[11px] font-black text-night"
          style={{ insetInlineEnd: '-0.375rem' }}
          dir="ltr"
        >
          {count}
        </span>
      )}
    </LocaleLink>
  );
}

export default function Navbar() {
  const { t } = useTranslation('common');
  const { settings } = useSettings();
  const { user } = useUser();
  const { count: cartCount } = useCart();
  const [open, setOpen] = useState(false);

  const navLinkClass = ({ isActive }) =>
    `relative rounded-lg px-3 py-2 text-sm font-bold transition ${
      isActive
        ? 'text-gold'
        : 'text-neutral-300 hover:bg-white/[0.04] hover:text-gold'
    }`;

  const mobileLinkClass = ({ isActive }) =>
    `rounded-lg px-4 py-2.5 text-sm font-bold transition ${
      isActive
        ? 'border-s-2 border-gold bg-gold/10 text-gold'
        : 'text-neutral-300 hover:bg-white/[0.04] hover:text-gold'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-night/85 backdrop-blur-lg">
      {/* Thin gold accent on top */}
      <div className="h-0.5 bg-gradient-to-l from-transparent via-gold/50 to-transparent" />
      <div className="container-page flex h-16 items-center gap-3 lg:gap-5">
        <LocaleLink to="/" className="group flex shrink-0 items-center gap-2.5">
          <BrandLogo logoGifUrl={settings.logoGifUrl} />
          <span className="flex flex-col leading-tight">
            <span className="text-lg font-black tracking-wide gold-text sm:text-xl">
              {settings.siteName}
            </span>
            <span className="hidden text-[10px] font-medium tracking-widest text-neutral-500 sm:block">
              {settings.subtitle}
            </span>
          </span>
        </LocaleLink>

        {/* Search — the marketplace centerpiece */}
        <SearchBox className="hidden max-w-md flex-1 md:block" />

        <nav className="hidden items-center gap-0.5 lg:flex">
          {links.map((l) => (
            <LocaleNavLink key={l.to} to={l.to} className={navLinkClass} end={l.to === '/'}>
              {t(l.label)}
            </LocaleNavLink>
          ))}
        </nav>

        <div className="ms-auto hidden items-center gap-2 md:flex">
          <LanguageToggle />
          <CurrencySwitcher />
          <CartBadge />
          {user ? (
            <>
              <LocaleLink
                to="/account/orders"
                className="hidden items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-sm font-bold text-neutral-300 transition hover:border-gold/40 hover:text-gold lg:flex"
              >
                📦 {t('nav.myOrders')}
              </LocaleLink>
              <UserMenu />
            </>
          ) : (
            <Link
              to={`/login?returnTo=${encodeURIComponent(window.location.pathname)}`}
              className="btn-gold px-5 py-2 text-sm"
            >
              {t('nav.login')}
            </Link>
          )}
        </div>

        <button
          type="button"
          className="ms-auto text-neutral-300 md:hidden"
          onClick={() => setOpen(!open)}
          aria-label={t('nav.menu')}
        >
          {open ? <CloseIcon /> : <MenuIcon />}
        </button>
      </div>

      {/* Category strip (desktop + mobile, horizontally scrollable) */}
      <CategoryBar />

      {open && (
        <nav className="border-t border-white/5 bg-night px-4 pb-4 pt-3 md:hidden">
          <SearchBox className="mb-3" onSubmitted={() => setOpen(false)} />
          <div className="flex flex-col gap-1">
            {links.map((l) => (
              <LocaleNavLink
                key={l.to}
                to={l.to}
                className={mobileLinkClass}
                end={l.to === '/'}
                onClick={() => setOpen(false)}
              >
                {t(l.label)}
              </LocaleNavLink>
            ))}
            <LocaleNavLink to="/cart" className={mobileLinkClass} onClick={() => setOpen(false)}>
              🛒 {t('nav.cart')}{cartCount > 0 ? ` (${cartCount})` : ''}
            </LocaleNavLink>
            <div className="flex items-center gap-2 px-4 py-1.5">
              <LanguageToggle className="shrink-0" onNavigated={() => setOpen(false)} />
              <CurrencySwitcher className="w-full" />
            </div>
            {user ? (
              <>
                {user.isAdmin && (
                  <NavLink to="/admin" className={mobileLinkClass} onClick={() => setOpen(false)}>
                    ⚙ {t('nav.adminPanel')}
                  </NavLink>
                )}
                <LocaleNavLink
                  to="/account"
                  className={mobileLinkClass}
                  onClick={() => setOpen(false)}
                >
                  {t('nav.myAccount')}
                </LocaleNavLink>
                <LocaleNavLink
                  to="/account/orders"
                  className={mobileLinkClass}
                  onClick={() => setOpen(false)}
                >
                  {t('nav.myOrders')}
                </LocaleNavLink>
              </>
            ) : (
              <Link
                to={`/login?returnTo=${encodeURIComponent(window.location.pathname)}`}
                className="btn-gold mt-2 text-sm"
                onClick={() => setOpen(false)}
              >
                {t('nav.login')}
              </Link>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
