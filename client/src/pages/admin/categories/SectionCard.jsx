import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import AspectPreview from '../../../components/admin/AspectPreview';
import { NO_SECTION } from '../../../lib/catalogTree';
import { ChevronDownIcon } from '../../../components/icons';
import CategoryIcon from '../../../components/CategoryIcon';
import Ico from '../../../components/admin/Ico';

/* One homepage section, with its categories nested inside it.

   This replaces the old layout, where sections lived in a separate block far
   BELOW the full category list and each section card rendered a chip for
   every category in the store — an O(sections × categories) wall of buttons
   that stopped being usable past about twenty categories. Membership is now
   edited on the category itself (one section per category, which is what the
   data model actually allows). */

/* Per-section UI state survives navigation (e.g. following «منتج» to the
   services page and coming back): open/collapsed, the settings panel, and any
   UNSAVED English draft all live in sessionStorage, keyed by section name.
   sessionStorage — not localStorage — so a closed tab starts clean. */
const uiKey = (entryKey, part) => `adm:cats:${part}:${entryKey}`;
const readUi = (key) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const writeUi = (key, value) => {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable (private mode quota) — state simply doesn't persist
  }
};
const readDraft = (key) => {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export default function SectionCard({
  entry,
  record, // HomeGroup document, or null for a name typed straight onto a category
  targetRatio = 0,
  onEditCategory,
  onAddCategory,
  onToggleVisible,
  onDeleteCategory,
  onRename,
  onDeleteSection,
  onUploadBanner,
  onRemoveBanner,
  onToggleBannerTitle,
  onSaveSettings,
  busy = false,
}) {
  const openKey = uiKey(entry.key, 'open');
  const settingsKey = uiKey(entry.key, 'settings');
  const draftKey = uiKey(entry.key, 'endraft');

  const [open, setOpenState] = useState(() => readUi(openKey) !== '0');
  const setOpen = (updater) =>
    setOpenState((v) => {
      const next = typeof updater === 'function' ? updater(v) : updater;
      writeUi(openKey, next ? null : '0');
      return next;
    });

  /* Banner + English translation are section SETTINGS, not daily work — they
     used to render always-open and made every card a full screen tall. Now
     they sit behind one toggle, closed by default (auto-open when an unsaved
     draft is waiting so it can never hide dirty work). */
  const [settingsOpen, setSettingsOpenState] = useState(
    () => readUi(settingsKey) === '1' || Boolean(readDraft(draftKey))
  );
  const setSettingsOpen = (updater) =>
    setSettingsOpenState((v) => {
      const next = typeof updater === 'function' ? updater(v) : updater;
      writeUi(settingsKey, next ? '1' : null);
      return next;
    });

  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(entry.name);
  const fileInput = useRef(null);

  /* Section settings (English overlay + link-preview/SEO text). One local
     draft persisted to sessionStorage while dirty, re-synced from the record
     once the saved values catch up (or when there is nothing unsaved). */
  const fromRecord = (rec) => ({
    enName: rec?.en?.name || '',
    enAlt: rec?.en?.imageAlt || '',
    seoTitle: rec?.seoTitle || '',
    seoDescription: rec?.seoDescription || '',
    enSeoTitle: rec?.en?.seoTitle || '',
    enSeoDescription: rec?.en?.seoDescription || '',
  });
  const FIELD_KEYS = Object.keys(fromRecord(null));
  const stored = readDraft(draftKey);
  const [form, setForm] = useState(() => ({ ...fromRecord(record), ...(stored || {}) }));
  const recKey = JSON.stringify(fromRecord(record));
  useEffect(() => {
    const saved = fromRecord(record);
    const pending = readDraft(draftKey);
    if (pending && FIELD_KEYS.some((k) => (pending[k] ?? saved[k]) !== saved[k])) {
      // Unsaved draft — keep it (the record reload came from some other action)
      setForm({ ...saved, ...pending });
      return;
    }
    // Saved values caught up (or nothing pending) — the draft has served its purpose
    writeUi(draftKey, null);
    setForm(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?._id, recKey]);

  const setField = (key, value) => {
    setForm((f) => {
      const next = { ...f, [key]: value };
      const saved = fromRecord(record);
      if (FIELD_KEYS.every((k) => next[k] === saved[k])) writeUi(draftKey, null);
      else writeUi(draftKey, JSON.stringify(next));
      return next;
    });
  };

  const savedNow = fromRecord(record);
  const enDirty = FIELD_KEYS.some((k) => form[k].trim() !== savedNow[k]);

  const shareUrl = `https://lightbuy.cloud/services?section=${encodeURIComponent(entry.name)}`;
  const [copied, setCopied] = useState(false);
  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable — the visible text can still be selected by hand
    }
  };

  const isOrphanBucket = entry.key === NO_SECTION;
  const title = isOrphanBucket ? 'بدون قسم' : entry.name;

  return (
    <section className="card !p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="rounded p-1 text-neutral-500 transition hover:text-white"
          >
            <ChevronDownIcon className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />
            <span className="sr-only">{open ? 'طيّ' : 'توسيع'}</span>
          </button>

          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onRename?.(entry, draft.trim());
                setRenaming(false);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                autoFocus
                className="input-sm !w-52"
                value={draft}
                maxLength={60}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button type="submit" className="btn-ghost">
                حفظ
              </button>
              <button type="button" className="btn-ghost" onClick={() => setRenaming(false)}>
                إلغاء
              </button>
            </form>
          ) : (
            <div className="min-w-0">
              <h2 className="truncate font-extrabold text-white">{title}</h2>
              <p className="text-xs text-neutral-500">
                <span dir="ltr">{entry.categories.length}</span> تصنيف ·{' '}
                <span dir="ltr">{entry.productCount}</span> منتج
                {isOrphanBucket && ' · تظهر كصفوف مستقلة بلا لافتة'}
              </p>
            </div>
          )}
        </div>

        {!isOrphanBucket && !renaming && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busy}
              className="btn-ghost"
              onClick={() => fileInput.current?.click()}
            >
              <Ico name={record?.image ? 'replace' : 'upload'} className="h-3.5 w-3.5" />
              {record?.image ? 'استبدال اللافتة' : 'لافتة القسم'}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onUploadBanner?.(entry, file);
              }}
            />
            <button
              type="button"
              disabled={busy}
              className="btn-ghost"
              onClick={() => {
                setDraft(entry.name);
                setRenaming(true);
              }}
            >
              إعادة تسمية
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-danger"
              onClick={() => onDeleteSection?.(entry)}
            >
              حذف القسم
            </button>
          </div>
        )}
      </header>

      {open && (
        <>
          {!isOrphanBucket && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                aria-expanded={settingsOpen}
                className="flex items-center gap-1.5 text-xs font-bold text-neutral-500 transition hover:text-gold"
              >
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 transition-transform ${settingsOpen ? '' : '-rotate-90'}`}
                />
                إعدادات القسم — اللافتة، رابط المشاركة والترجمة الإنجليزية
                {enDirty && (
                  <span className="badge-warn">تعديلات غير محفوظة</span>
                )}
              </button>

              {settingsOpen && (
                <div className="mt-3 space-y-4 rounded-xl border border-white/5 bg-coal/40 p-3">
                  {record?.image && (
                    <div>
                      <AspectPreview
                        src={record.image}
                        alt={record.imageAlt || entry.name}
                        width={record.imageWidth}
                        height={record.imageHeight}
                        mode="natural"
                        targetRatio={targetRatio}
                        collapsible
                      />
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <label className="flex cursor-pointer items-center gap-2 text-xs text-neutral-300">
                          <input
                            type="checkbox"
                            checked={record.showTitle === true}
                            onChange={(e) => onToggleBannerTitle?.(record, e.target.checked)}
                            className="h-3.5 w-3.5 accent-gold"
                          />
                          اكتب اسم القسم فوق الصورة
                        </label>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => onRemoveBanner?.(entry, record)}
                        >
                          حذف اللافتة
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Shareable link + its preview text (what Discord/Google
                      show for this section's URL — injected server-side) */}
                  <div>
                    <p className="mb-2 text-xs font-extrabold text-neutral-300">
                      رابط القسم ومعاينته
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <code
                        dir="ltr"
                        className="max-w-full truncate rounded-lg border border-white/10 bg-night px-2.5 py-1.5 text-[11px] text-neutral-300"
                      >
                        {shareUrl}
                      </code>
                      <button type="button" className="btn-ghost" onClick={copyShareUrl}>
                        <Ico name={copied ? 'check' : 'copy'} className="h-3.5 w-3.5" />
                        {copied ? 'نُسخ' : 'نسخ الرابط'}
                      </button>
                    </div>
                    <div className="mt-2 grid gap-2">
                      <input
                        className="input-sm"
                        maxLength={70}
                        placeholder={`عنوان المعاينة (اختياري — الافتراضي: ${entry.name} | LIGHT STORE)`}
                        value={form.seoTitle}
                        onChange={(e) => setField('seoTitle', e.target.value)}
                      />
                      <textarea
                        className="input-sm min-h-16"
                        maxLength={300}
                        placeholder="وصف المعاينة (اختياري — يظهر تحت العنوان في ديسكورد وجوجل، والأفضل حتى 160 حرفاً)"
                        value={form.seoDescription}
                        onChange={(e) => setField('seoDescription', e.target.value)}
                      />
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500">
                      لافتة القسم أعلاه هي صورة المعاينة — وبدون لافتة يُستخدم شعار المتجر
                    </p>
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-extrabold text-neutral-300">English (اختياري)</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        className="input-sm"
                        dir="ltr"
                        maxLength={60}
                        placeholder="English section name"
                        value={form.enName}
                        onChange={(e) => setField('enName', e.target.value)}
                      />
                      <input
                        className="input-sm"
                        dir="ltr"
                        maxLength={200}
                        placeholder="English banner alt text"
                        value={form.enAlt}
                        onChange={(e) => setField('enAlt', e.target.value)}
                      />
                      <input
                        className="input-sm"
                        dir="ltr"
                        maxLength={70}
                        placeholder="English preview title"
                        value={form.enSeoTitle}
                        onChange={(e) => setField('enSeoTitle', e.target.value)}
                      />
                      <input
                        className="input-sm"
                        dir="ltr"
                        maxLength={300}
                        placeholder="English preview description"
                        value={form.enSeoDescription}
                        onChange={(e) => setField('enSeoDescription', e.target.value)}
                      />
                    </div>
                    <p className="mt-1 text-[10px] text-neutral-500">
                      أي حقل يُترك فارغاً سيُعرض بالعربية للزوار الإنجليز — الاسم العربي يبقى هو
                      الرابط بين القسم وتصنيفاته
                    </p>
                  </div>

                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy || !enDirty}
                    onClick={() =>
                      onSaveSettings?.(entry, {
                        seoTitle: form.seoTitle.trim(),
                        seoDescription: form.seoDescription.trim(),
                        en: {
                          name: form.enName.trim(),
                          imageAlt: form.enAlt.trim(),
                          seoTitle: form.enSeoTitle.trim(),
                          seoDescription: form.enSeoDescription.trim(),
                        },
                      })
                    }
                  >
                    حفظ الإعدادات
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="mt-4 space-y-2">
            {entry.categories.length === 0 ? (
              <p className="alert-info text-xs">
                لا توجد تصنيفات في هذا القسم — لن يظهر على الرئيسية إطلاقاً
              </p>
            ) : (
              entry.categories.map((cat) => (
                <div
                  key={cat._id}
                  className={`flex flex-wrap items-center gap-3 rounded-xl border p-3 transition ${
                    cat.visible === false
                      ? 'border-white/5 bg-white/[0.02]'
                      : 'border-white/10 bg-coal/40'
                  }`}
                >
                  {cat.image ? (
                    <img
                      src={cat.image}
                      alt=""
                      loading="lazy"
                      className="h-10 w-16 shrink-0 rounded border border-white/5 object-cover"
                    />
                  ) : (
                    <span className="flex h-10 w-16 shrink-0 items-center justify-center rounded border border-white/5 bg-night text-lg">
                      <CategoryIcon
                        icon={cat.icon}
                        fallback={<Ico name="placeholder" className="text-gold/40" />}
                      />
                    </span>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-bold text-white">
                        <CategoryIcon icon={cat.icon} className="me-1.5 inline-block align-[-0.125em]" />
                        {cat.name}
                      </h3>
                      {cat.visible === false && <span className="badge-muted">مخفي</span>}
                      {cat.productCount === 0 && <span className="badge-warn">بلا منتجات</span>}
                    </div>
                    <p className="truncate text-xs text-neutral-500">
                      <span dir="ltr">{cat.slug}</span> · ترتيب{' '}
                      <span dir="ltr">{cat.sortOrder ?? 0}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Link to={`/admin/services?category=${cat._id}`} className="btn-ghost">
                      <span dir="ltr">{cat.productCount}</span>&nbsp;منتج
                    </Link>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => onToggleVisible?.(cat)}
                    >
                      {cat.visible === false ? 'إظهار' : 'إخفاء'}
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => onEditCategory?.(cat)}>
                      تعديل
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      title={
                        cat.productCount > 0
                          ? 'انقل المنتجات لتصنيف آخر أولاً — الحذف يُرفض والتصنيف غير فارغ'
                          : 'حذف التصنيف نهائياً'
                      }
                      onClick={() => onDeleteCategory?.(cat)}
                    >
                      حذف
                    </button>
                  </div>
                </div>
              ))
            )}

            <button
              type="button"
              onClick={() => onAddCategory?.(isOrphanBucket ? '' : entry.name)}
              className="w-full rounded-xl border border-dashed border-white/15 py-2.5 text-xs font-bold text-neutral-500 transition hover:border-gold/40 hover:text-gold"
            >
              + تصنيف جديد {isOrphanBucket ? '' : `في «${entry.name}»`}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
