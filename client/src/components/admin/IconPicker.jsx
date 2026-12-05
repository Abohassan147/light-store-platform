import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Icon } from '@iconify/react';
import { CloseIcon, SearchIcon } from '../icons';
import Ico from './Ico';
import {
  FEATURED_COLLECTIONS,
  STARTER_ICONS,
  cacheKey,
  collectionUrl,
  collectionsUrl,
  isIconifyName,
  parseCollectionResponse,
  parseCollections,
  parseSearchResponse,
  searchUrl,
} from '../../lib/iconify';

/* Session cache. Module scope on purpose — it outlives the component, so
   re-opening the picker (or re-typing a word) costs zero requests for the
   rest of the page's life. */
const resultCache = new Map();
let collectionsCache = null;

const SEARCH_DEBOUNCE = 300;
const GRID = 'grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10';

function IconCell({ name, selected, onPick }) {
  const short = name.slice(name.indexOf(':') + 1);
  return (
    <button
      type="button"
      onClick={() => onPick(name)}
      title={name}
      aria-pressed={selected}
      className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 transition ${
        selected
          ? 'border-gold/60 bg-gold/15 text-gold'
          : 'border-white/5 bg-night/50 text-neutral-300 hover:border-gold/40 hover:bg-gold/5 hover:text-gold'
      }`}
    >
      <Icon icon={name} className="h-6 w-6" aria-hidden="true" />
      <span
        dir="ltr"
        className={`w-full truncate text-center text-[10px] leading-tight ${
          selected ? 'text-gold/80' : 'text-neutral-500'
        }`}
      >
        {short}
      </span>
    </button>
  );
}

/* Reusable Iconify picker.

     <IconPicker value={form.icon} onChange={(icon) => set('icon', icon)} />

   `value` is the single string stored in the database ("lucide:bot"), and
   that string is all onChange ever emits. No icon package is bundled: names
   are resolved by @iconify/react from the public API at render time, and the
   modal browses that same API.

   Icons saved before this picker existed are emoji. They are shown as-is and
   never rewritten — an old category keeps its 🤖 until an admin picks a new
   icon deliberately (CategoryIcon renders both shapes everywhere). */
export default function IconPicker({ value = '', onChange, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [prefix, setPrefix] = useState('');
  const [icons, setIcons] = useState(STARTER_ICONS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [collections, setCollections] = useState(collectionsCache || []);
  const [attempt, setAttempt] = useState(0); // bumping it retries a failed fetch
  const searchRef = useRef(null);
  const previouslyFocused = useRef(null);

  const current = typeof value === 'string' ? value.trim() : '';
  const isIconify = isIconifyName(current);

  // 300ms debounce — typing "discord" fires one request, not seven
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), SEARCH_DEBOUNCE);
    return () => clearTimeout(timer);
  }, [query]);

  /* Esc closes the picker only. The listener is capture-phase and stops the
     event, so the drawer this picker usually sits in does not close too. */
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  // Collection dropdown — fetched once per session
  useEffect(() => {
    if (!open || collectionsCache) return undefined;
    const controller = new AbortController();
    fetch(collectionsUrl(), { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then((data) => {
        collectionsCache = parseCollections(data);
        setCollections(collectionsCache);
      })
      .catch(() => {
        /* the dropdown falls back to the featured prefixes — see `options` */
      });
    return () => controller.abort();
  }, [open]);

  /* What the grid shows:
       no text, no collection → the built-in starter shelf (no request)
       no text, a collection  → that collection's own icons
       text                   → /search, narrowed by ?prefix when one is set */
  useEffect(() => {
    if (!open) return undefined;
    const q = debounced.trim();

    if (!q && !prefix) {
      setIcons(STARTER_ICONS);
      setLoading(false);
      setError('');
      return undefined;
    }

    const key = cacheKey(q, prefix);
    if (resultCache.has(key)) {
      setIcons(resultCache.get(key));
      setLoading(false);
      setError('');
      return undefined;
    }

    // A request for an older query is aborted, not merely ignored — otherwise
    // a slow "b" can land after "bot" and repaint the grid with the wrong set
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetch(q ? searchUrl(q, { prefix }) : collectionUrl(prefix), { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then((data) => {
        const names = q ? parseSearchResponse(data) : parseCollectionResponse(data, prefix);
        resultCache.set(key, names);
        setIcons(names);
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setError('تعذر جلب الأيقونات من Iconify — تحقق من الاتصال ثم أعد المحاولة');
        setIcons([]);
        setLoading(false);
      });
    return () => controller.abort();
  }, [open, debounced, prefix, attempt]);

  const openPicker = useCallback(() => {
    if (disabled) return;
    previouslyFocused.current = document.activeElement;
    setOpen(true);
    setError('');
    setTimeout(() => searchRef.current?.focus(), 60);
  }, [disabled]);

  const close = useCallback(() => {
    setOpen(false);
    previouslyFocused.current?.focus?.();
    previouslyFocused.current = null;
  }, []);

  const pick = (name) => {
    onChange?.(name);
    close();
  };

  const clear = () => onChange?.('');

  // Featured prefixes stand in until /collections answers (or if it never does)
  const options = useMemo(
    () =>
      collections.length
        ? collections
        : FEATURED_COLLECTIONS.map((p) => ({ prefix: p, title: p, total: 0 })),
    [collections]
  );

  const preview = (className) => {
    if (!current) return <Ico name="placeholder" className={`${className} text-neutral-600`} />;
    if (isIconify) return <Icon icon={current} className={className} aria-hidden="true" />;
    return (
      <span className={className} aria-hidden="true">
        {current}
      </span>
    );
  };

  const searching = debounced.trim().length > 0;

  const modal = (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-night/80 p-0 backdrop-blur-sm sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onMouseDown={(e) => {
            // Only when the press STARTED on the backdrop, so dragging a
            // selection out of the modal never closes it
            if (e.target === e.currentTarget) close();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="اختيار أيقونة"
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.15 }}
            className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-card shadow-2xl sm:h-[80vh] sm:rounded-2xl"
          >
            {/* Sticky header: title, search, collection filter */}
            <div className="shrink-0 space-y-3 border-b border-white/10 px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-extrabold text-white">اختيار أيقونة</h2>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    Select Icon — مكتبة Iconify كاملة، تُحمّل الأيقونة المختارة فقط
                  </p>
                </div>
                <button
                  type="button"
                  onClick={close}
                  aria-label="إغلاق"
                  className="shrink-0 rounded-lg p-1.5 text-neutral-400 transition hover:bg-white/5 hover:text-white"
                >
                  <CloseIcon className="h-5 w-5" />
                </button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <SearchIcon className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
                  <input
                    ref={searchRef}
                    className="input-sm ps-9"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="ابحث بالإنجليزية: bot, game, cart, discord…"
                    aria-label="بحث الأيقونات"
                  />
                </div>
                <select
                  className="input-sm sm:w-60"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  aria-label="مجموعة الأيقونات"
                >
                  <option value="">كل المجموعات</option>
                  {options.map((c) => (
                    <option key={c.prefix} value={c.prefix}>
                      {c.title}
                      {c.total ? ` (${c.total})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Scrollable grid */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {loading ? (
                <div className={GRID} aria-busy="true">
                  {Array.from({ length: 40 }, (_, i) => (
                    <div
                      key={i}
                      className="h-[68px] animate-pulse rounded-xl border border-white/5 bg-white/5"
                    />
                  ))}
                </div>
              ) : error ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                  <p className="alert-error max-w-md">{error}</p>
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-ghost">
                    إعادة المحاولة
                  </button>
                </div>
              ) : icons.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
                  <p className="text-sm text-neutral-400">
                    لا توجد أيقونات مطابقة{searching ? ` لـ «${debounced.trim()}»` : ''}
                  </p>
                  <p className="text-xs text-neutral-600">
                    أسماء الأيقونات إنجليزية — جرّب كلمة أخرى أو غيّر المجموعة
                  </p>
                </div>
              ) : (
                <>
                  <p className="mb-3 text-[11px] font-bold text-neutral-500">
                    {searching
                      ? `${icons.length} نتيجة`
                      : prefix
                        ? `أيقونات مجموعة ${prefix} — اكتب في البحث للمزيد`
                        : 'أيقونات مقترحة — اكتب في البحث للوصول إلى مكتبة Iconify كاملة'}
                  </p>
                  <div className={GRID}>
                    {icons.map((name) => (
                      <IconCell key={name} name={name} selected={name === current} onPick={pick} />
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Sticky footer: what is selected right now + the exits */}
            <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-white/10 bg-coal px-5 py-3.5">
              <span className="icon-tile h-10 w-10 shrink-0 text-xl">{preview('h-5 w-5')}</span>
              <span dir="ltr" className="min-w-0 flex-1 truncate text-xs font-bold text-neutral-400">
                {current || '—'}
              </span>
              <button type="button" onClick={clear} disabled={!current} className="btn-danger">
                إزالة الأيقونة
              </button>
              <button type="button" onClick={close} className="btn-primary">
                تم
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      {/* The field: the whole row opens the picker */}
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openPicker();
          }
        }}
        className={`input flex items-center gap-2.5 !py-2 ${
          disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:border-gold/40'
        }`}
      >
        <span className="icon-tile h-9 w-9 shrink-0 text-lg">{preview('h-5 w-5')}</span>
        {current ? (
          <span dir="ltr" className="min-w-0 flex-1 truncate text-start text-sm text-neutral-300">
            {current}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm text-neutral-500">بدون أيقونة</span>
        )}
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            openPicker();
          }}
          className="btn-ghost shrink-0"
        >
          تصفح
        </button>
        {current && (
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              clear();
            }}
            aria-label="إزالة الأيقونة"
            title="إزالة الأيقونة"
            className="shrink-0 rounded-lg p-1.5 text-neutral-500 transition hover:bg-red-500/10 hover:text-red-300"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {typeof document !== 'undefined' && createPortal(modal, document.body)}
    </>
  );
}
