import { useEffect, useRef, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import { useSettings } from '../../context/SettingsContext';
import { settingsEnForm, settingsEnPayload } from '../../lib/adminEnForms';

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // matches the server-side media limit

/* Animated GIF store logo — uploaded/replaced/deleted immediately through the
   S3 media endpoints (separate from the text-settings form save). */
function LogoGifSection({ logoGifUrl, onChanged }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: 'ok' | 'error', text }

  const pickError = (file) => {
    if (file.type !== 'image/gif' || !/\.gif$/i.test(file.name)) {
      return 'اللوجو المتحرك يقبل ملف GIF فقط — PNG وJPG وWebP وSVG مرفوضة';
    }
    if (file.size > MAX_LOGO_BYTES) return 'حجم الملف أكبر من 5MB';
    return null;
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // same file can be re-picked after an error
    if (!file) return;
    const invalid = pickError(file);
    if (invalid) return setMsg({ type: 'error', text: invalid });

    setBusy(true);
    setMsg(null);
    try {
      const data = new FormData();
      data.append('logo', file);
      await api.post('/admin/settings/logo', data);
      await onChanged();
      setMsg({ type: 'ok', text: 'تم حفظ اللوجو المتحرك بنجاح' });
    } catch (err) {
      // Upload failed → the saved logo setting is untouched on the server
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر رفع اللوجو') });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.delete('/admin/settings/logo');
      await onChanged();
      setMsg({ type: 'ok', text: 'تم حذف اللوجو — سيظهر الشعار الافتراضي' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر حذف اللوجو') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-extrabold text-white">لوجو المتجر المتحرك</h2>
        <p className="mt-1 text-sm text-neutral-400">
          ملف GIF يظهر بجانب اسم المتجر في شريط التنقل — بدون لوجو يظهر الشعار الافتراضي ✦
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {logoGifUrl ? (
          <img
            src={logoGifUrl}
            alt="معاينة اللوجو المتحرك"
            width="64"
            height="64"
            className="h-16 w-16 rounded-xl border border-gold/20 bg-night object-contain"
          />
        ) : (
          <span className="flex h-16 w-16 items-center justify-center rounded-xl border border-white/10 bg-night text-2xl text-gold">
            ✦
          </span>
        )}

        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/gif"
            className="hidden"
            onChange={handleUpload}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="btn-gold px-5 py-2 text-sm"
          >
            {busy ? 'جارٍ المعالجة...' : logoGifUrl ? 'استبدال اللوجو' : 'رفع لوجو GIF'}
          </button>
          {logoGifUrl && (
            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className="rounded-xl border border-red-500/30 px-5 py-2 text-sm font-bold text-red-400 transition hover:bg-red-500/10"
            >
              حذف اللوجو
            </button>
          )}
        </div>
      </div>

      {msg && (
        <p
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-red-500/30 bg-red-500/10 text-red-400'
          }`}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}

const BG_ACCEPT = 'image/jpeg,image/png,image/webp';
const BG_INTENSITIES = [
  { key: 'light', label: 'خفيفة', hint: 'الافتراضي — الأنسب للقراءة' },
  { key: 'medium', label: 'متوسطة', hint: 'حضور أوضح مع قراءة مريحة' },
  { key: 'strong', label: 'واضحة', hint: 'الأقوى — تأكد من وضوح النصوص' },
];
// Mirror of the storefront's BG_INTENSITY_CLASS opacities (Layout.jsx)
const BG_PREVIEW_OPACITY = { light: 0.1, medium: 0.18, strong: 0.28 };

/* Site-wide background image: pick → local preview → save (S3), replace,
   delete, and a 3-level visibility control. The preview box simulates the
   storefront exactly (same opacity map + dark gradient + sample text), so
   the admin sees the real effect BEFORE saving anything. */
function BackgroundSection({ backgroundUrl, intensity, onChanged }) {
  const inputRef = useRef(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingPreview, setPendingPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: 'ok' | 'error', text }

  const previewUrl = pendingPreview || backgroundUrl;

  const pickError = (file) => {
    if (!BG_ACCEPT.split(',').includes(file.type)) {
      return 'الصيغ المقبولة للخلفية: JPG أو PNG أو WebP فقط';
    }
    if (file.size > MAX_LOGO_BYTES) return 'حجم الملف أكبر من 5MB';
    return null;
  };

  const handlePick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // same file can be re-picked after an error
    if (!file) return;
    const invalid = pickError(file);
    if (invalid) return setMsg({ type: 'error', text: invalid });
    setMsg(null);
    setPendingFile(file);
    const reader = new FileReader();
    reader.onload = () => setPendingPreview(reader.result);
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!pendingFile) return;
    setBusy(true);
    setMsg(null);
    try {
      const data = new FormData();
      data.append('background', pendingFile);
      await api.post('/admin/settings/background', data);
      await onChanged();
      setPendingFile(null);
      setPendingPreview('');
      setMsg({ type: 'ok', text: 'تم حفظ خلفية الموقع بنجاح' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر رفع الخلفية') });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.delete('/admin/settings/background');
      await onChanged();
      setMsg({ type: 'ok', text: 'تم حذف الخلفية — عاد الموقع للخلفية السوداء الافتراضية' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر حذف الخلفية') });
    } finally {
      setBusy(false);
    }
  };

  const setIntensity = async (key) => {
    if (key === intensity) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.put('/admin/settings', { backgroundIntensity: key });
      await onChanged();
      setMsg({ type: 'ok', text: 'تم حفظ شدّة ظهور الخلفية' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر حفظ شدّة الظهور') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="font-extrabold text-white">خلفية الموقع</h2>
        <p className="mt-1 text-sm leading-relaxed text-neutral-400">
          صورة تظهر خلف كل صفحات المتجر بشفافية منخفضة وتعتيم متدرّج، فلا تؤثر على قراءة
          النصوص والبطاقات. بدون صورة يبقى الموقع بخلفيته السوداء الحالية. يُفضّل صورة غامقة
          بدقة 1920×1080 فأعلى · JPG / PNG / WebP · حتى 5MB
        </p>
      </div>

      {/* Live storefront simulation — same opacity + gradient as Layout.jsx */}
      <div className="relative h-44 overflow-hidden rounded-xl border border-white/10 bg-night">
        {previewUrl && (
          <img
            src={previewUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={{ opacity: BG_PREVIEW_OPACITY[intensity] ?? BG_PREVIEW_OPACITY.light }}
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-night/80 via-transparent to-night/85" />
        <div className="relative flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
          {previewUrl ? (
            <>
              <p className="font-extrabold text-white">هكذا ستبدو النصوص فوق الخلفية</p>
              <p className="text-xs text-neutral-400">
                معاينة مطابقة للموقع الحقيقي بدرجة الظهور المختارة
                {pendingFile && ' — لم تُحفظ الصورة بعد'}
              </p>
            </>
          ) : (
            <p className="text-sm text-neutral-500">لا توجد خلفية — الموقع يستخدم الخلفية السوداء الافتراضية</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input ref={inputRef} type="file" accept={BG_ACCEPT} className="hidden" onChange={handlePick} />
        {pendingFile ? (
          <>
            <button type="button" disabled={busy} onClick={handleSave} className="btn-gold px-5 py-2 text-sm">
              {busy ? 'جارٍ الحفظ...' : '✔ حفظ الخلفية'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingFile(null);
                setPendingPreview('');
                setMsg(null);
              }}
              className="rounded-xl border border-white/10 px-5 py-2 text-sm font-bold text-neutral-300 transition hover:border-white/30"
            >
              إلغاء
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="btn-gold px-5 py-2 text-sm"
            >
              {backgroundUrl ? 'استبدال الخلفية' : 'رفع صورة خلفية'}
            </button>
            {backgroundUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="rounded-xl border border-red-500/30 px-5 py-2 text-sm font-bold text-red-400 transition hover:bg-red-500/10"
              >
                حذف الخلفية
              </button>
            )}
          </>
        )}
      </div>

      <div>
        <p className="label !mb-2">شدّة ظهور الخلفية</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {BG_INTENSITIES.map((level) => {
            const selected = intensity === level.key;
            return (
              <button
                key={level.key}
                type="button"
                disabled={busy}
                onClick={() => setIntensity(level.key)}
                aria-pressed={selected}
                className={`flex flex-col gap-0.5 rounded-xl border px-4 py-2.5 text-start transition ${
                  selected
                    ? 'border-gold/50 bg-gold/5'
                    : 'border-white/10 bg-night/40 hover:border-white/25'
                }`}
              >
                <span className="text-sm font-bold text-white">
                  {level.label}
                  {selected && <span className="ms-2 text-gold">✓</span>}
                </span>
                <span className="text-[10px] text-neutral-500">{level.hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      {msg && (
        <p
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-red-500/30 bg-red-500/10 text-red-400'
          }`}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}

const socialFields = [
  { key: 'discord', label: 'ديسكورد' },
  { key: 'instagram', label: 'انستغرام' },
  { key: 'twitter', label: 'تويتر' },
  { key: 'youtube', label: 'يوتيوب' },
  { key: 'tiktok', label: 'تيك توك' },
];

const TIER_META = [
  { key: 'regular', label: 'Regular Customer', dot: 'bg-sky-400' },
  { key: 'premium', label: 'Premium Customer', dot: 'bg-gold' },
  { key: 'vip', label: 'VIP Customer', dot: 'bg-violet-400' },
];

/* Per-customer abuse limits. The `max` values MIRROR the hard ceilings in
   server/lib/cartLimits.js — the server rejects anything above them, this is
   just so the admin sees the wall before hitting save. */
const ABUSE_LIMIT_META = [
  {
    key: 'maxPendingOrders',
    label: 'الحد الأقصى للطلبات غير المدفوعة',
    max: 20,
    hint: 'كل طلب غير مدفوع يحجز قناة ديسكورد وجلسة دفع وكوبوناً. يشمل طلبات التسعير المفتوحة.',
  },
  {
    key: 'maxOpenTickets',
    label: 'الحد الأقصى للتذاكر المفتوحة',
    max: 10,
    hint: 'تذاكر الطلبات + تذاكر لوحة الديسكورد معاً. يُحتسب 0 عند تعطّل البوت حتى لا يتعطّل الشراء.',
  },
  {
    key: 'orderCooldownSeconds',
    label: 'المهلة بين الطلبات (ثانية)',
    max: 3600,
    hint: 'تمنع التكرار السريع والضغط المزدوج. حتى مع 0 يبقى حارس ٣ ثوانٍ ضد الإرسال المزدوج.',
  },
  {
    key: 'maxOrdersPerDay',
    label: 'الحد الأقصى للطلبات خلال ٢٤ ساعة',
    max: 100,
    hint: 'نافذة متدحرجة، وليست يوماً تقويمياً — لا يمكن تجاوزها بالانتظار حتى منتصف الليل.',
  },
];

const DEFAULT_ABUSE_LIMITS = {
  maxOpenTickets: 3,
  maxPendingOrders: 3,
  orderCooldownSeconds: 60,
  maxOrdersPerDay: 10,
};

/* Human sentence describing when a tier's role is granted — mirrors
   lib/orderRoles.js: BOTH thresholds must pass, 0 = no requirement */
function tierConditionSummary(tier) {
  const orders = Number(tier.minimumPaidOrders) || 0;
  const spent = Number(tier.minimumTotalSpent) || 0;
  const cur = (tier.currency || '').trim();
  const parts = [];
  if (orders > 0) parts.push(`${orders} ${orders === 1 ? 'طلب مدفوع' : 'طلبات مدفوعة'}`);
  if (spent > 0) parts.push(`إنفاق صافٍ ${spent}${cur ? ` ${cur}` : ''}`);
  if (!parts.length) return 'بدون شروط — تُمنح الرتبة لكل عميل مربوط بديسكورد';
  return `تُمنح الرتبة عند تحقيق: ${parts.join(' + ')}`;
}

/* RTL-safe toggle switch (logical inset — no peer/translate direction bugs) */
function ToggleSwitch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60 ${
        checked ? 'bg-gold' : 'bg-white/10'
      }`}
    >
      <span
        className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-200"
        style={{ insetInlineStart: checked ? 'calc(100% - 1.375rem)' : '0.125rem' }}
      />
    </button>
  );
}

/* Multi-currency configuration — self-contained (its own load/save) so the
   main settings form stays untouched. Prices are stored in USD; each enabled
   currency converts via the fetched rate (or the admin's manual override),
   plus an optional markup to absorb Stripe's settlement FX fee. */
const CURRENCY_CHOICES = [
  { code: 'eur', label: 'يورو EUR €' },
  { code: 'ils', label: 'شيكل ILS ₪' },
  { code: 'aed', label: 'درهم إماراتي AED' },
  { code: 'sar', label: 'ريال سعودي SAR' },
  { code: 'gbp', label: 'جنيه إسترليني GBP £' },
];

function CurrencySection() {
  const [state, setState] = useState(null); // /admin/currency payload
  const [enabled, setEnabled] = useState([]);
  const [markup, setMarkup] = useState({});
  const [manual, setManual] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { type: 'ok' | 'error', text }

  const load = async () => {
    const { data } = await api.get('/admin/currency');
    setState(data);
    setEnabled(data.enabledCurrencies.filter((c) => c !== 'usd'));
    setMarkup(Object.fromEntries(Object.entries(data.markupPercent || {}).map(([k, v]) => [k, String(v)])));
    setManual(Object.fromEntries(Object.entries(data.manualRates || {}).map(([k, v]) => [k, String(v)])));
  };
  useEffect(() => {
    load().catch(() => setMsg({ type: 'error', text: 'تعذر تحميل إعدادات العملات' }));
  }, []);

  const toggle = (code) =>
    setEnabled((list) => (list.includes(code) ? list.filter((c) => c !== code) : [...list, code]));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.put('/admin/settings', {
        currencyConfig: {
          enabledCurrencies: ['usd', ...enabled],
          markupPercent: Object.fromEntries(
            Object.entries(markup).map(([k, v]) => [k, v === '' ? 0 : Number(v)])
          ),
          manualRates: Object.fromEntries(
            Object.entries(manual).map(([k, v]) => [k, v === '' ? 0 : Number(v)])
          ),
        },
      });
      await load();
      setMsg({ type: 'ok', text: 'تم حفظ إعدادات العملات' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'تعذر حفظ إعدادات العملات') });
    } finally {
      setBusy(false);
    }
  };

  const refreshRates = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.post('/admin/currency/refresh');
      await load();
      setMsg({ type: 'ok', text: 'تم تحديث أسعار الصرف من المصدر' });
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, 'فشل جلب أسعار الصرف') });
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;

  const fmtRate = (v) => (v == null ? '—' : Number(v).toFixed(4));

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-extrabold text-white">عملات الدفع</h2>
          <p className="mt-1 text-sm text-neutral-400">
            الأسعار تُخزَّن بالدولار وتُعرض وتُحصَّل بعملة الزبون حسب سعر الصرف — الدولار مفعّل دائماً
          </p>
        </div>
        <button type="button" onClick={refreshRates} disabled={busy} className="btn-outline !py-2 text-xs">
          🔄 تحديث الأسعار الآن
        </button>
      </div>

      <p className="text-xs text-neutral-500">
        آخر جلب للأسعار:{' '}
        <span className={state.fresh ? 'text-emerald-400' : 'text-red-400'}>
          {state.fetchedAt ? new Date(state.fetchedAt).toLocaleString('ar-EG') : 'لم يتم بعد'}
          {state.fresh ? '' : ' — قديمة! المتجر يعرض الدولار فقط حتى نجاح التحديث'}
        </span>
      </p>

      <div className="space-y-3">
        {CURRENCY_CHOICES.map(({ code, label }) => {
          const on = enabled.includes(code);
          return (
            <div key={code} className="rounded-xl border border-white/10 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-neutral-200">
                <input type="checkbox" checked={on} onChange={() => toggle(code)} />
                {label}
                <span className="ms-auto text-xs font-normal text-neutral-500" dir="ltr">
                  1 USD = {fmtRate(state.feedRates?.[code])}
                </span>
              </label>
              {on && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label">هامش إضافي % (لامتصاص رسوم صرف Stripe)</label>
                    <input
                      className="input"
                      type="number"
                      dir="ltr"
                      min="0"
                      max="50"
                      step="0.1"
                      value={markup[code] ?? ''}
                      onChange={(e) => setMarkup((m) => ({ ...m, [code]: e.target.value }))}
                      placeholder="0"
                    />
                  </div>
                  <div>
                    <label className="label">سعر صرف يدوي (يتجاوز المصدر — اتركه فارغاً للتلقائي)</label>
                    <input
                      className="input"
                      type="number"
                      dir="ltr"
                      min="0"
                      step="0.0001"
                      value={manual[code] ?? ''}
                      onChange={(e) => setManual((m) => ({ ...m, [code]: e.target.value }))}
                      placeholder={fmtRate(state.feedRates?.[code])}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {msg && (
        <p
          className={`rounded-lg border px-4 py-2.5 text-sm ${
            msg.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-red-500/30 bg-red-500/10 text-red-400'
          }`}
        >
          {msg.text}
        </p>
      )}

      <button type="button" onClick={save} disabled={busy} className="btn-gold px-6 py-2 text-sm">
        حفظ إعدادات العملات
      </button>
    </div>
  );
}

export default function SettingsManage() {
  const { refresh } = useSettings();
  const [form, setForm] = useState(null);
  const [logoGifUrl, setLogoGifUrl] = useState('');
  const [background, setBackground] = useState({ url: '', intensity: 'light' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { type: 'ok' | 'error', text }

  // Re-read the saved media settings (logo + background) after an
  // upload/delete/intensity change and push them site-wide
  const reloadMedia = async () => {
    const { data } = await api.get('/settings');
    setLogoGifUrl(data.logoGifUrl || '');
    setBackground({
      url: data.backgroundImageUrl || '',
      intensity: data.backgroundIntensity || 'light',
    });
    await refresh();
  };

  const emptyTier = {
    enabled: false,
    displayName: '',
    description: '',
    roleId: '',
    minimumPaidOrders: 0,
    minimumTotalSpent: 0,
    currency: '',
    priority: 0,
    badgeColor: '',
  };
  const [tierWarnings, setTierWarnings] = useState([]);

  useEffect(() => {
    api
      .get('/admin/settings')
      .then(({ data }) => {
        setLogoGifUrl(data.logoGifUrl || '');
        setBackground({
          url: data.backgroundImageUrl || '',
          intensity: data.backgroundIntensity || 'light',
        });
        return setForm({
          siteName: data.siteName || '',
          subtitle: data.subtitle || '',
          discordInviteUrl: data.discordInviteUrl || '',
          discordTicketUrl: data.discordTicketUrl || '',
          socialLinks: { ...data.socialLinks },
          footerText: data.footerText || '',
          maintenanceMode: !!data.maintenanceMode,
          supportEmail: data.supportEmail || '',
          whatsappNumber: data.whatsappNumber || '',
          discordName: data.discordName || '',
          businessName: data.businessName || 'Light Store',
          responseTime: data.responseTime || '24 - 48 ساعة',
          customerTiers: {
            regular: { ...emptyTier, ...(data.customerTiers?.regular || {}) },
            premium: { ...emptyTier, ...(data.customerTiers?.premium || {}) },
            vip: { ...emptyTier, ...(data.customerTiers?.vip || {}) },
          },
          abuseLimits: { ...DEFAULT_ABUSE_LIMITS, ...(data.abuseLimits || {}) },
          // Optional English storefront variants (lib/adminEnForms.js) —
          // empty fields fall back to the Arabic for English visitors
          en: settingsEnForm(data),
        });
      })
      .catch(() => setMessage({ type: 'error', text: 'تعذر تحميل الإعدادات' }));
  }, []);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setEn = (key, value) => setForm((f) => ({ ...f, en: { ...f.en, [key]: value } }));
  const setSocial = (key, value) =>
    setForm((f) => ({ ...f, socialLinks: { ...f.socialLinks, [key]: value } }));
  const setTier = (tier, key, value) =>
    setForm((f) => ({
      ...f,
      customerTiers: {
        ...f.customerTiers,
        [tier]: { ...f.customerTiers[tier], [key]: value },
      },
    }));
  // Sent as numbers: the server rejects anything that isn't a whole integer,
  // and an empty input would otherwise arrive as '' and fail that check
  const setAbuseLimit = (key, value) =>
    setForm((f) => ({
      ...f,
      abuseLimits: { ...f.abuseLimits, [key]: value === '' ? 0 : Number(value) },
    }));

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const { data } = await api.put('/admin/settings', {
        ...form,
        en: settingsEnPayload(form.en),
      });
      setTierWarnings(Array.isArray(data?.tierWarnings) ? data.tierWarnings : []);
      await refresh();
      setMessage({ type: 'ok', text: 'تم حفظ الإعدادات بنجاح' });
    } catch (err) {
      setMessage({ type: 'error', text: apiErrorMessage(err, 'تعذر حفظ الإعدادات') });
    } finally {
      setSaving(false);
    }
  };

  if (!form) return <Loader />;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-8 text-2xl font-black text-white">إعدادات الموقع</h1>

      <div className="mb-6 space-y-6">
        <LogoGifSection logoGifUrl={logoGifUrl} onChanged={reloadMedia} />
        <BackgroundSection
          backgroundUrl={background.url}
          intensity={background.intensity}
          onChanged={reloadMedia}
        />
        <CurrencySection />
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="card space-y-4">
          <h2 className="font-extrabold text-white">الهوية</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">اسم الموقع</label>
              <input className="input" value={form.siteName} onChange={(e) => set('siteName', e.target.value)} />
            </div>
            <div>
              <label className="label">العنوان الفرعي (يظهر تحت الشعار)</label>
              <input className="input" value={form.subtitle} onChange={(e) => set('subtitle', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">نص الفوتر</label>
              <input className="input" value={form.footerText} onChange={(e) => set('footerText', e.target.value)} placeholder="اتركه فارغاً لعرض النص الافتراضي" />
            </div>
          </div>
        </div>

        {/* Optional English storefront variants of the identity strings only —
            currency/media/Discord/technical settings never ride inside `en`
            (see lib/adminEnForms.js for the exact supported shape). */}
        <div className="card space-y-4">
          <h2 className="font-extrabold text-white">الهوية بالإنجليزية (اختياري)</h2>
          <p className="alert-info text-[11px]">
            تظهر هذه القيم لزوار النسخة الإنجليزية فقط — أي حقل يُترك فارغاً سيُعرض بقيمته العربية
            أعلاه.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">اسم الموقع بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.siteName}
                onChange={(e) => setEn('siteName', e.target.value)}
              />
            </div>
            <div>
              <label className="label">العنوان الفرعي بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.subtitle}
                onChange={(e) => setEn('subtitle', e.target.value)}
              />
            </div>
            <div>
              <label className="label">وقت الاستجابة بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.responseTime}
                onChange={(e) => setEn('responseTime', e.target.value)}
                placeholder="24 - 48 hours"
              />
            </div>
            <div>
              <label className="label">نص الفوتر بالإنجليزية</label>
              <input
                className="input"
                dir="ltr"
                value={form.en.footerText}
                onChange={(e) => setEn('footerText', e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="card space-y-4">
          <h2 className="font-extrabold text-white">روابط ديسكورد</h2>
          <div>
            <label className="label">رابط دعوة السيرفر</label>
            <input className="input" dir="ltr" value={form.discordInviteUrl} onChange={(e) => set('discordInviteUrl', e.target.value)} placeholder="https://discord.gg/..." />
          </div>
          <div>
            <label className="label">رابط تذكرة الطلب (يُستخدم في أزرار "اطلب عبر ديسكورد")</label>
            <input className="input" dir="ltr" value={form.discordTicketUrl} onChange={(e) => set('discordTicketUrl', e.target.value)} placeholder="https://discord.com/channels/..." />
          </div>
        </div>

        <div className="card space-y-4">
          <h2 className="font-extrabold text-white">معلومات الدعم (تظهر في صفحة تواصل معنا)</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">البريد الإلكتروني للدعم</label>
              <input
                className="input"
                dir="ltr"
                type="email"
                value={form.supportEmail}
                onChange={(e) => set('supportEmail', e.target.value)}
                placeholder="support@example.com"
              />
            </div>
            <div>
              <label className="label">اسم حساب الديسكورد</label>
              <input
                className="input"
                dir="ltr"
                value={form.discordName}
                onChange={(e) => set('discordName', e.target.value)}
                placeholder="lightstore"
              />
            </div>
            <div>
              <label className="label">الاسم التجاري</label>
              <input
                className="input"
                value={form.businessName}
                onChange={(e) => set('businessName', e.target.value)}
                placeholder="Light Store"
              />
            </div>
            <div>
              <label className="label">وقت الاستجابة المتوقع</label>
              <input
                className="input"
                value={form.responseTime}
                onChange={(e) => set('responseTime', e.target.value)}
                placeholder="24 - 48 ساعة"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label">رقم واتساب</label>
              <input
                className="input"
                dir="ltr"
                inputMode="numeric"
                value={form.whatsappNumber}
                onChange={(e) => set('whatsappNumber', e.target.value)}
                placeholder="972501234567"
              />
              <p className="mt-1.5 text-xs text-neutral-500">
                اكتب الرقم مع كود الدولة بدون + أو مسافات — اتركه فارغاً لإخفاء زر واتساب من الموقع
              </p>
            </div>
          </div>
        </div>

        <div className="card space-y-4">
          <h2 className="font-extrabold text-white">روابط التواصل</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {socialFields.map((field) => (
              <div key={field.key}>
                <label className="label">{field.label}</label>
                <input
                  className="input"
                  dir="ltr"
                  value={form.socialLinks[field.key] || ''}
                  onChange={(e) => setSocial(field.key, e.target.value)}
                  placeholder="https://..."
                />
              </div>
            ))}
          </div>
        </div>

        <div className="card space-y-4">
          <div>
            <h2 className="font-extrabold text-white">مستويات العملاء (رتب Discord)</h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-400">
              معطلة افتراضياً. عند تفعيل مستوى يمنح البوت رتبته لمن يحقق كلا الشرطين معاً:
              عدد الطلبات المدفوعة غير المسترجعة + صافي الإنفاق الفعلي (بعد الخصومات وخصم
              المبالغ المستردة جزئياً). يُمنح أعلى مستوى مستحق فقط وتُزال رتب المستويات
              الأدنى — الرتب الأخرى لا تُمس أبداً. شرط قيمته 0 يعني «بدون حد أدنى» لذلك
              البُعد.
            </p>
          </div>
          {TIER_META.map(({ key, label, dot }) => {
            const tier = form.customerTiers[key];
            return (
              <div
                key={key}
                className={`rounded-xl border p-4 transition ${
                  tier.enabled ? 'border-gold/25 bg-night/40' : 'border-white/5 bg-night/20'
                }`}
              >
                {/* Header: name + live status line + toggle — never an empty box */}
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot} ${
                        tier.enabled ? '' : 'opacity-30'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-bold text-white" dir="auto">
                        {tier.displayName || label}
                      </p>
                      <p className="truncate text-[11px] text-neutral-500">
                        {tier.enabled
                          ? tierConditionSummary(tier)
                          : 'معطّل — فعّل هذا المستوى لضبط شروط منح الرتبة'}
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={tier.enabled}
                    onChange={(v) => setTier(key, 'enabled', v)}
                    label={`تفعيل مستوى ${tier.displayName || label}`}
                  />
                </div>

                {tier.enabled && (
                  <div className="mt-4 space-y-4 border-t border-white/5 pt-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="label">اسم المستوى (للعرض)</label>
                        <input
                          className="input"
                          value={tier.displayName}
                          onChange={(e) => setTier(key, 'displayName', e.target.value)}
                          placeholder={label}
                          maxLength={100}
                        />
                      </div>
                      <div>
                        <label className="label">معرّف رتبة Discord (Role ID)</label>
                        <input
                          className="input"
                          dir="ltr"
                          inputMode="numeric"
                          value={tier.roleId}
                          onChange={(e) => setTier(key, 'roleId', e.target.value)}
                          placeholder="123456789012345678"
                        />
                        <p className="mt-1 text-[10px] text-neutral-500">
                          فارغ = يُستخدم معرّف الرتبة من إعدادات الخادم (env) إن وُجد
                        </p>
                      </div>
                    </div>
                    <div>
                      <label className="label">وصف المستوى (اختياري — يظهر في لوحة الإدارة)</label>
                      <input
                        className="input"
                        value={tier.description}
                        onChange={(e) => setTier(key, 'description', e.target.value)}
                        maxLength={300}
                      />
                    </div>

                    {/* Earning conditions — the actual role-granting thresholds */}
                    <div className="rounded-xl border border-white/5 bg-coal/60 p-4">
                      <p className="mb-3 text-sm font-extrabold text-white">شروط الاستحقاق</p>
                      <div className="grid gap-4 sm:grid-cols-3">
                        <div>
                          <label className="label">الحد الأدنى للطلبات المدفوعة</label>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            step="1"
                            dir="ltr"
                            value={tier.minimumPaidOrders}
                            onChange={(e) => setTier(key, 'minimumPaidOrders', e.target.value)}
                          />
                          <p className="mt-1 text-[10px] text-neutral-500">0 = بدون حد أدنى</p>
                        </div>
                        <div>
                          <label className="label">الحد الأدنى لصافي الإنفاق</label>
                          <input
                            className="input"
                            type="number"
                            min="0"
                            step="0.01"
                            dir="ltr"
                            value={tier.minimumTotalSpent}
                            onChange={(e) => setTier(key, 'minimumTotalSpent', e.target.value)}
                          />
                          <p className="mt-1 text-[10px] text-neutral-500">
                            0 = بدون حد أدنى · يُحسب بعد الخصومات والاستردادات
                          </p>
                        </div>
                        <div>
                          <label className="label">عملة الحد الأدنى</label>
                          <input
                            className="input"
                            dir="ltr"
                            value={tier.currency}
                            onChange={(e) => setTier(key, 'currency', e.target.value)}
                            placeholder="USD"
                            maxLength={10}
                          />
                          <p className="mt-1 text-[10px] text-neutral-500">
                            للعرض فقط — الطلبات كلها بعملة المتجر
                          </p>
                        </div>
                      </div>
                      <p className="mt-3 rounded-lg border border-white/5 bg-night px-3 py-2 text-xs text-neutral-300">
                        {tierConditionSummary(tier)}
                        {' — '}
                        <span className="text-neutral-500">
                          يجب تحقيق الشرطين معاً، ويُمنح أعلى مستوى مستحق فقط
                        </span>
                      </p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="label">الأولوية (الأعلى رقماً = المستوى الأعلى)</label>
                        <input
                          className="input"
                          type="number"
                          step="1"
                          dir="ltr"
                          value={tier.priority}
                          onChange={(e) => setTier(key, 'priority', e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="label">لون الشارة في لوحة الإدارة (اختياري)</label>
                        <select
                          className="input"
                          value={tier.badgeColor}
                          onChange={(e) => setTier(key, 'badgeColor', e.target.value)}
                        >
                          <option value="">افتراضي</option>
                          <option value="gold">ذهبي</option>
                          <option value="sky">أزرق</option>
                          <option value="emerald">زمردي</option>
                          <option value="violet">بنفسجي</option>
                          <option value="rose">وردي</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {tierWarnings.map((w) => (
            <p
              key={w}
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-400"
            >
              ⚠ {w}
            </p>
          ))}
        </div>

        <div className="card space-y-4">
          <div>
            <h2 className="font-extrabold text-white">حدود الحماية (لكل عميل)</h2>
            <p className="mt-1 text-sm leading-relaxed text-neutral-400">
              تمنع إغراق المتجر بطلبات وتذاكر وهمية. تُطبَّق على الحساب وليس على عنوان
              الـ IP، فمكتب كامل خلف اتصال واحد لا يتشارك حداً واحداً. القيمة 0 تعني
              «بلا حد» لذلك البُعد، وكل قيمة محدودة بسقف ثابت في الخادم لا يمكن تجاوزه.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {ABUSE_LIMIT_META.map(({ key, label, max, hint }) => (
              <div key={key}>
                <label className="label">{label}</label>
                <input
                  className="input"
                  type="number"
                  min="0"
                  max={max}
                  step="1"
                  dir="ltr"
                  value={form.abuseLimits[key]}
                  onChange={(e) => setAbuseLimit(key, e.target.value)}
                />
                <p className="mt-1 text-[10px] leading-relaxed text-neutral-500">
                  الحد الأعلى المسموح {max} · {hint}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <h2 className="font-extrabold text-white">وضع الصيانة</h2>
              <p className="mt-1 text-sm text-neutral-400">
                عند التفعيل يظهر للزوار شاشة صيانة، وتبقى لوحة التحكم متاحة
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.maintenanceMode}
              onChange={(e) => set('maintenanceMode', e.target.checked)}
              className="h-5 w-5 shrink-0 accent-gold"
            />
          </label>
        </div>

        {message && (
          <p
            className={`rounded-lg border px-4 py-2.5 text-sm ${
              message.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-red-500/30 bg-red-500/10 text-red-400'
            }`}
          >
            {message.text}
          </p>
        )}

        <button type="submit" disabled={saving} className="btn-gold px-8">
          {saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
        </button>
      </form>
    </div>
  );
}
