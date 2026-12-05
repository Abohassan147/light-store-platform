/* Pure form logic for the product (service) editor.

   Extracted verbatim from ServicesManage.jsx, where ~120 lines of pricing and
   payload rules lived inside a 913-line component and were therefore
   untestable — the project has no React test runner, so anything worth
   testing has to live in a module like this one (same reason homeCatalog.js,
   serviceFilters.js and pricing.js exist).

   The server validates authoritatively (serviceBody + validateServicePricing-
   Config in server/lib/pricing.js). Nothing here is a security boundary; it
   exists so the form never SENDS an incoherent payload and can warn the admin
   before they hit save.

   No React, no mutation of inputs. */

// Hard per-line quantity ceiling — mirrors server/lib/cartLimits.js
// Explicit .js so plain Node (client/test) resolves it, not just Vite
import { CART_MAX_QTY_PER_LINE } from './cartLimits.js';

// Mirrors the server's Stripe floor/ceiling (server/lib/pricing.js)
export const MIN_PAYABLE = 0.5;
export const MAX_PAYABLE = 100000;

/* The English translation of a question rides ON the question row itself
   (enLabel/enOptions), so adding, removing or reordering base questions keeps
   the two languages aligned by construction. */
export const EMPTY_QUESTION = {
  label: '',
  type: 'text',
  required: false,
  options: [],
  enLabel: '',
  enOptions: [],
};

/* Question kinds offered in the admin editor — mirrors the server enum
   (server/models/Service.js QUESTION_TYPES). `select` = the customer picks
   ONE option, `multiselect` = any number of them; both need an options list. */
export const QUESTION_TYPE_OPTIONS = [
  { value: 'text', label: 'نص قصير' },
  { value: 'textarea', label: 'نص طويل' },
  { value: 'select', label: 'اختيار واحد' },
  { value: 'multiselect', label: 'اختيار متعدد' },
];
export const questionNeedsOptions = (type) => type === 'select' || type === 'multiselect';

export const EMPTY_FORM = {
  title: '',
  slug: '',
  shortDescription: '',
  fullDescription: '',
  category: '',
  priceType: 'quote',
  priceAmount: 0,
  allowOnlinePayment: false,
  allowQuantity: false,
  minQuantity: 1,
  maxQuantity: 1,
  orderQuestions: [],
  deliveryTime: '',
  features: '',
  requirements: '',
  image: '',
  imageAlt: '',
  seoTitle: '',
  seoDescription: '',
  seoKeywords: '',
  seoImage: '',
  available: true,
  featured: false,
  sortOrder: 0,
  discordRoleId: '',
  autoCreateTicket: true,
  autoGrantRoleOnPayment: false,
  discountEnabled: false,
  discountType: 'percent',
  discountPercent: 0,
  discountSalePrice: 0,
  discountStartsAt: '',
  discountEndsAt: '',
  // Stock + marketing baselines. stockReserved / soldCount / ratingSum /
  // ratingCount never appear here — the server manages them exclusively and
  // ignores them if sent (routes/admin.js serviceBody).
  stockEnabled: false,
  stockQuantity: 0,
  lowStockThreshold: 10,
  soldCountBaseline: 0,
  baselineRatingAverage: 0,
  baselineRatingCount: 0,
  // Optional English content — folded into the nested `en` object the server
  // overlays for English visitors (lib/localize.js). Empty = Arabic fallback,
  // so none of these fields carry any validation beyond trimming.
  enTitle: '',
  enShortDescription: '',
  enFullDescription: '',
  enPrice: '',
  enDeliveryTime: '',
  enFeatures: '',
  enRequirements: '',
  enImageAlt: '',
  enSeoTitle: '',
  enSeoDescription: '',
  enSeoKeywords: '',
};

/* The flat en* form fields, in one place: toPayload folds them into the
   nested `en` object and then strips them, mirroring the discount* fields. */
const EN_FLAT_FIELDS = [
  'enTitle',
  'enShortDescription',
  'enFullDescription',
  'enPrice',
  'enDeliveryTime',
  'enFeatures',
  'enRequirements',
  'enImageAlt',
  'enSeoTitle',
  'enSeoDescription',
  'enSeoKeywords',
];

export const linesToArray = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

// ISO date ↔ <input type="datetime-local"> value (local time, no seconds)
export const toLocalInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

/* Live warning while editing — mirrors the server's save-time pricing rules.
   Returns an Arabic message, or '' when the configuration is coherent. */
export function pricingConfigWarning(form) {
  if (!form) return '';
  const amount = Number(form.priceAmount) || 0;
  if (form.priceType === 'quote') return '';
  if (!(amount > 0)) {
    return form.priceType === 'starts_from'
      ? 'حدّد الحد الأدنى للسعر — لن تُحفظ الخدمة بدونه'
      : 'حدّد السعر بالدولار — لن تُحفظ الخدمة بدونه';
  }
  if (amount > MAX_PAYABLE) {
    return `المبلغ الرقمي يتجاوز الحد الأعلى المسموح (${MAX_PAYABLE}) — تأكد من صحة الإدخال`;
  }
  if (form.priceType === 'fixed' && form.allowOnlinePayment && amount < MIN_PAYABLE) {
    return `الدفع الإلكتروني يتطلب سعراً لا يقل عن ${MIN_PAYABLE} — لن تُحفظ الخدمة بدونه`;
  }
  return '';
}

/* Live warning for the quantity configuration — mirrors
   validateServiceQuantityConfig in server/lib/pricing.js.
   Returns an Arabic message, or '' when coherent. */
export function quantityConfigWarning(form) {
  if (!form?.allowQuantity) return '';
  if (form.priceType !== 'fixed') {
    return 'تعدد الكمية متاح فقط للخدمات ذات السعر الثابت';
  }
  const min = Number(form.minQuantity);
  const max = Number(form.maxQuantity);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < 1) {
    return 'حدّي الكمية يجب أن يكونا رقمين صحيحين أكبر من صفر';
  }
  if (min > max) return 'الحد الأدنى للكمية لا يمكن أن يتجاوز الحد الأقصى';
  if (max > CART_MAX_QTY_PER_LINE) {
    return `الحد الأقصى للكمية لا يمكن أن يتجاوز ${CART_MAX_QTY_PER_LINE}`;
  }
  return '';
}

/* Incoherent pricing on an EXISTING service — legacy data saved before the
   server-side validation existed. Flagged in the list so the admin fixes it. */
export function servicePricingIssue(service) {
  if (!service) return '';
  if (service.allowOnlinePayment && service.priceType !== 'fixed') {
    return 'الدفع الإلكتروني يتطلب سعراً ثابتاً';
  }
  if (service.discount?.enabled && service.priceType !== 'fixed') {
    return 'التخفيض متاح للسعر الثابت فقط';
  }
  if (
    service.priceType === 'fixed' &&
    service.allowOnlinePayment &&
    !(service.priceAmount >= MIN_PAYABLE)
  ) {
    return 'بدون مبلغ رقمي صالح للدفع';
  }
  if (service.priceType !== 'quote' && !(service.priceAmount > 0)) {
    return 'السعر نصي فقط — حدّد المبلغ الرقمي';
  }
  return '';
}

/* The price exactly as the storefront derives it — the legacy free-text
   `price` is never shown as a price here (it is display-only fallback data). */
export function derivedPriceLabel(service) {
  const amount = Number(service?.priceAmount) || 0;
  if (service?.priceType === 'quote') return 'حسب الطلب';
  if (!(amount > 0)) return 'يحتاج تحديث التسعير';
  const money = Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
  return service.priceType === 'starts_from' ? `يبدأ من ${money}` : money;
}

/* A legacy service still depends on the old free-text price when it has a
   displayable type but no numeric amount — the admin must pick a real price. */
export const dependsOnLegacyPriceText = (service) =>
  !!service && service.priceType !== 'quote' && !(service.priceAmount > 0) && !!service.price;

/* Switching the pricing type resets the options the new type cannot support:
   starts_from/quote never keep online payment or a discount. Returns a NEW
   form object. */
export function applyPriceType(form, type) {
  const isFixed = type === 'fixed';
  return {
    ...form,
    priceType: type,
    allowOnlinePayment: isFixed ? form.allowOnlinePayment : false,
    discountEnabled: isFixed ? form.discountEnabled : false,
    // Multi-quantity needs a unit price to multiply
    allowQuantity: isFixed ? form.allowQuantity : false,
  };
}

/* Live preview of the final price after the direct discount — display only;
   the server recomputes and validates authoritatively on save.
   Returns null (no discount), { error } or { base, final, percent }. */
export function discountPreview(form) {
  if (!form?.discountEnabled) return null;
  const base = Number(form.priceAmount) || 0;
  if (!(base > 0)) return { error: 'حدد المبلغ الرقمي للخدمة أولاً حتى يعمل التخفيض' };

  let final;
  if (form.discountType === 'price') {
    const sale = Number(form.discountSalePrice) || 0;
    if (!(sale > 0 && sale < base)) {
      return { error: 'السعر المخفّض يجب أن يكون أكبر من صفر وأقل من السعر الأصلي' };
    }
    final = sale;
  } else {
    const p = Number(form.discountPercent) || 0;
    if (!(p > 0 && p < 100)) return { error: 'نسبة الخصم يجب أن تكون بين 1 و 99' };
    final = Math.round(base * (1 - p / 100) * 100) / 100;
  }
  return { base, final, percent: Math.round((1 - final / base) * 100) };
}

/* Service document → flat form state. */
export function toForm(service) {
  if (!service) return { ...EMPTY_FORM };
  return {
    title: service.title || '',
    slug: service.slug || '',
    shortDescription: service.shortDescription || '',
    fullDescription: service.fullDescription || '',
    category: service.category?._id || service.category || '',
    priceType: service.priceType || 'quote',
    priceAmount: service.priceAmount || 0,
    allowOnlinePayment: !!service.allowOnlinePayment,
    allowQuantity: !!service.allowQuantity,
    minQuantity: service.minQuantity || 1,
    maxQuantity: service.maxQuantity || 1,
    orderQuestions: (service.orderQuestions || []).map((q, i) => ({
      label: q.label,
      type: q.type || 'text',
      required: !!q.required,
      options: q.options || [],
      // en.orderQuestions maps BY INDEX onto the base questions (server
      // contract) — merging it onto each row keeps that alignment for free
      enLabel: service.en?.orderQuestions?.[i]?.label || '',
      enOptions: service.en?.orderQuestions?.[i]?.options || [],
    })),
    deliveryTime: service.deliveryTime || '',
    features: (service.features || []).join('\n'),
    requirements: (service.requirements || []).join('\n'),
    image: service.image || '',
    imageAlt: service.imageAlt || '',
    seoTitle: service.seoTitle || '',
    seoDescription: service.seoDescription || '',
    seoKeywords: service.seoKeywords || '',
    seoImage: service.seoImage || '',
    // `available` defaults to true on the model; an explicit false must survive
    available: service.available !== false,
    featured: !!service.featured,
    sortOrder: service.sortOrder || 0,
    discordRoleId: service.discordRoleId || '',
    autoCreateTicket: service.autoCreateTicket !== false,
    autoGrantRoleOnPayment: !!service.autoGrantRoleOnPayment,
    discountEnabled: !!service.discount?.enabled,
    discountType: service.discount?.type || 'percent',
    discountPercent: service.discount?.percent || 0,
    discountSalePrice: service.discount?.salePrice || 0,
    discountStartsAt: toLocalInput(service.discount?.startsAt),
    discountEndsAt: toLocalInput(service.discount?.endsAt),
    stockEnabled: !!service.stockEnabled,
    stockQuantity: service.stockQuantity || 0,
    lowStockThreshold: service.lowStockThreshold ?? 10,
    soldCountBaseline: service.soldCountBaseline || 0,
    baselineRatingAverage: service.baselineRatingAverage || 0,
    baselineRatingCount: service.baselineRatingCount || 0,
    enTitle: service.en?.title || '',
    enShortDescription: service.en?.shortDescription || '',
    enFullDescription: service.en?.fullDescription || '',
    enPrice: service.en?.price || '',
    enDeliveryTime: service.en?.deliveryTime || '',
    enFeatures: (service.en?.features || []).join('\n'),
    enRequirements: (service.en?.requirements || []).join('\n'),
    enImageAlt: service.en?.imageAlt || '',
    enSeoTitle: service.en?.seoTitle || '',
    enSeoDescription: service.en?.seoDescription || '',
    enSeoKeywords: service.en?.seoKeywords || '',
  };
}

/* Form state → API payload.

   The flat discount* fields are folded into the nested `discount` object the
   model expects, and the incoherent combinations are normalised away rather
   than sent and rejected: only fixed-price services carry online payment or a
   discount, and a quote service never carries a numeric amount. */
export function toPayload(form) {
  const isFixed = form.priceType === 'fixed';
  /* Blank base questions are dropped; the English rows are extracted from the
     SAME filtered list, so en.orderQuestions always aligns by index with the
     base questions the server actually stores. */
  const questions = (form.orderQuestions || []).filter((q) => String(q.label || '').trim());
  const payload = {
    ...form,
    slug: String(form.slug || '').trim() || undefined,
    features: linesToArray(form.features),
    requirements: linesToArray(form.requirements),
    sortOrder: Number(form.sortOrder) || 0,
    priceAmount: form.priceType === 'quote' ? 0 : Number(form.priceAmount) || 0,
    allowOnlinePayment: isFixed ? !!form.allowOnlinePayment : false,
    // Quantity off → the bounds are meaningless; send the neutral 1/1 rather
    // than stale numbers a later toggle would silently resurrect
    allowQuantity: isFixed ? !!form.allowQuantity : false,
    minQuantity: isFixed && form.allowQuantity ? Number(form.minQuantity) || 1 : 1,
    maxQuantity: isFixed && form.allowQuantity ? Number(form.maxQuantity) || 1 : 1,
    orderQuestions: questions.map(({ label, type, required, options }) => ({
      label,
      type,
      required,
      options,
    })),
    /* Always the WHOLE en object — the server replaces it when the key is
       present, so a cleared field genuinely clears the translation. */
    en: {
      title: String(form.enTitle || '').trim(),
      shortDescription: String(form.enShortDescription || '').trim(),
      fullDescription: String(form.enFullDescription || '').trim(),
      price: String(form.enPrice || '').trim(),
      deliveryTime: String(form.enDeliveryTime || '').trim(),
      features: linesToArray(form.enFeatures),
      requirements: linesToArray(form.enRequirements),
      orderQuestions: questions.map((q) => ({
        label: String(q.enLabel || '').trim(),
        options: (q.enOptions || []).map((o) => String(o).trim()).filter(Boolean),
      })),
      imageAlt: String(form.enImageAlt || '').trim(),
      seoTitle: String(form.enSeoTitle || '').trim(),
      seoDescription: String(form.enSeoDescription || '').trim(),
      seoKeywords: String(form.enSeoKeywords || '').trim(),
    },
    discount: {
      enabled: isFixed && !!form.discountEnabled,
      type: form.discountType,
      percent: Number(form.discountPercent) || 0,
      salePrice: Number(form.discountSalePrice) || 0,
      startsAt: fromLocalInput(form.discountStartsAt),
      endsAt: fromLocalInput(form.discountEndsAt),
    },
    // Whole non-negative units; the server clamps again (serviceBody)
    stockEnabled: !!form.stockEnabled,
    stockQuantity: Math.max(0, Math.trunc(Number(form.stockQuantity)) || 0),
    lowStockThreshold: Math.max(0, Math.trunc(Number(form.lowStockThreshold)) || 0),
    soldCountBaseline: Math.max(0, Math.trunc(Number(form.soldCountBaseline)) || 0),
    baselineRatingAverage: Math.min(5, Math.max(0, Number(form.baselineRatingAverage) || 0)),
    baselineRatingCount: Math.max(0, Math.trunc(Number(form.baselineRatingCount)) || 0),
  };
  delete payload.discountEnabled;
  delete payload.discountType;
  delete payload.discountPercent;
  delete payload.discountSalePrice;
  delete payload.discountStartsAt;
  delete payload.discountEndsAt;
  for (const key of EN_FLAT_FIELDS) delete payload[key];
  return payload;
}

/* Live warning for the stock configuration — advisory only (any combination
   is storable; these are the ones that are almost certainly a mistake).
   Returns an Arabic message, or '' when coherent. */
export function stockConfigWarning(form) {
  if (!form?.stockEnabled) return '';
  const quantity = Number(form.stockQuantity);
  if (!Number.isInteger(quantity) || quantity < 0) {
    return 'كمية المخزون يجب أن تكون رقماً صحيحاً صفراً أو أكبر';
  }
  if (quantity === 0) {
    return 'المخزون مفعّل والكمية صفر — ستظهر الخدمة «نفذت الكمية» ولن يمكن شراؤها';
  }
  const threshold = Number(form.lowStockThreshold);
  if (!Number.isInteger(threshold) || threshold < 0) {
    return 'حد التنبيه يجب أن يكون رقماً صحيحاً صفراً أو أكبر';
  }
  return '';
}

/* Live warning for the marketing baselines: both rating fields have to be
   set together for the credit to exist (lib/ratings.js ignores a count
   without an average and vice versa). Returns an Arabic message or ''. */
export function baselineConfigWarning(form) {
  const average = Number(form?.baselineRatingAverage) || 0;
  const count = Math.trunc(Number(form?.baselineRatingCount)) || 0;
  if (average > 0 && count <= 0) {
    return 'حدد عدد التقييمات الأساسية أيضاً — متوسط بلا عدد لا يُعرض';
  }
  if (count > 0 && !(average > 0)) {
    return 'حدد متوسط التقييم الأساسي أيضاً — عدد بلا متوسط لا يُعرض';
  }
  if (average > 5) return 'متوسط التقييم الأساسي لا يمكن أن يتجاوز 5';
  return '';
}

/* Which drawer tab a field belongs to, so a server validation error can dot
   the right tab instead of leaving the admin hunting across seven of them. */
export const FIELD_TABS = {
  title: 'basic',
  slug: 'basic',
  shortDescription: 'basic',
  fullDescription: 'basic',
  category: 'basic',
  available: 'basic',
  featured: 'basic',
  sortOrder: 'basic',
  image: 'image',
  imageAlt: 'image',
  priceType: 'pricing',
  priceAmount: 'pricing',
  allowOnlinePayment: 'pricing',
  allowQuantity: 'pricing',
  minQuantity: 'pricing',
  maxQuantity: 'pricing',
  deliveryTime: 'pricing',
  discount: 'pricing',
  features: 'details',
  requirements: 'details',
  orderQuestions: 'questions',
  discordRoleId: 'discord',
  autoCreateTicket: 'discord',
  autoGrantRoleOnPayment: 'discord',
  seoTitle: 'seo',
  seoDescription: 'seo',
  seoKeywords: 'seo',
  seoImage: 'seo',
  stockEnabled: 'stock',
  stockQuantity: 'stock',
  lowStockThreshold: 'stock',
  soldCountBaseline: 'stock',
  baselineRatingAverage: 'stock',
  baselineRatingCount: 'stock',
  // English fields carry no validation, but a hypothetical server 400 about
  // them should still dot the right tab
  ...Object.fromEntries(EN_FLAT_FIELDS.map((key) => [key, 'english'])),
  en: 'english',
};

/* Client-side required-field check, keyed by tab. Mirrors the model's
   `required: true` fields plus the pricing coherence rule, so the drawer can
   mark the offending tab BEFORE a round trip. */
export function validateForm(form) {
  const errors = {};
  if (!String(form.title || '').trim()) errors.title = 'العنوان مطلوب';
  if (!String(form.shortDescription || '').trim()) {
    errors.shortDescription = 'الوصف المختصر مطلوب';
  }
  if (!form.category) errors.category = 'اختر التصنيف';

  const pricing = pricingConfigWarning(form);
  if (pricing) errors.priceAmount = pricing;

  // A select/multiselect question with no options renders an unanswerable
  // field for the customer — blocked here; blank-label rows are dropped by
  // toPayload anyway
  const emptySelect = (form.orderQuestions || []).find(
    (q) => questionNeedsOptions(q.type) && String(q.label || '').trim() && !(q.options || []).length
  );
  if (emptySelect) {
    errors.orderQuestions = `سؤال «${emptySelect.label.trim()}» من نوع اختيار بدون خيارات — أضف الخيارات (اكتب الخيار واضغط Enter) أو غيّر نوعه`;
  }

  const preview = discountPreview(form);
  if (preview?.error) errors.discount = preview.error;

  const quantity = quantityConfigWarning(form);
  if (quantity) errors.maxQuantity = quantity;

  // Baselines are display-only, but an unusable half-configuration should
  // block the save the same way an incoherent discount does
  const baseline = baselineConfigWarning(form);
  if (baseline) errors.baselineRatingAverage = baseline;

  return errors;
}

/* Tab keys carrying at least one error — feeds the red dot on Tabs. */
export function invalidTabs(errors) {
  const tabs = new Set();
  for (const field of Object.keys(errors || {})) {
    const tab = FIELD_TABS[field];
    if (tab) tabs.add(tab);
  }
  return tabs;
}
