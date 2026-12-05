import { LocaleLink } from '../../i18n/LocaleLink';

/* Legacy → canonical placement mapping (mirror of the server's
   LEGACY_PLACEMENTS). The public API already normalizes; this is for the
   admin API, which returns documents as stored. hero_side_top/bottom were
   the pre-rail side placements — their ads keep working and feed the
   full-height rail on the same side they always showed on. */
export const LEGACY_PLACEMENTS = {
  hero: 'hero_main',
  between_sections: 'mid_page',
  sidebar: 'mid_page',
  hero_side_top: 'right_rail',
  hero_side_bottom: 'left_rail',
};

export function normalizePlacement(placement) {
  return LEGACY_PLACEMENTS[placement] || placement;
}

const size = (width, height, extra = {}) => ({
  width,
  height,
  ratio: width / height,
  aspectRatio: `${width} / ${height}`,
  objectFit: 'cover',
  ...extra,
});

export const AD_PLACEMENT_ORDER = [
  'hero_main',
  'right_rail',
  'left_rail',
  'top_ticker',
  'mid_page',
  'category_spotlight',
];

export const AD_PLACEMENT_SPECS = {
  hero_main: {
    label: '🎬 السلايدر الرئيسي (Hero)',
    ratioLabel: '16:5 ديسكتوب · ‎≈3:2 موبايل',
    desktop: size(1920, 600, {
      name: 'Desktop Hero',
      locked: true,
      note: 'يطابق نسبة إطار السلايدر على الشاشات الكبيرة (aspect 1920/600) — يُعرض بدون قص.',
    }),
    mobile: size(800, 515, {
      name: 'Mobile Hero',
      note: 'محسوب من حاوية الموبايل الفعلية 342 × 220 عند عرض 390px (تُستخدم تحت 640px).',
    }),
  },
  /* Homepage rails: every rail card keeps the IMAGE's natural aspect ratio
     (w-full, auto height) so the artwork is never cropped, stretched or
     letterboxed — any consistent portrait works; 360×800 is the recommended
     upload. The rails are hidden below 1280px, so no mobile variant. */
  right_rail: {
    label: '🟨 العمود الإعلاني الأيمن',
    ratioLabel: '9:20 بورتريه (أي نسبة تُعرض كاملة)',
    desktop: size(360, 800, {
      name: 'Right Rail Ad',
      objectFit: 'contain',
      note: 'الصورة تُعرض كاملة بنسبتها الأصلية دون أي قص — بورتريه عمودي ثابت لكل الإعلانات يعطي أنظف نتيجة.',
    }),
    mobile: null,
    mobileHidden: true,
  },
  left_rail: {
    label: '🟧 العمود الإعلاني الأيسر',
    ratioLabel: '9:20 بورتريه (أي نسبة تُعرض كاملة)',
    desktop: size(360, 800, {
      name: 'Left Rail Ad',
      objectFit: 'contain',
      note: 'الصورة تُعرض كاملة بنسبتها الأصلية دون أي قص — بورتريه عمودي ثابت لكل الإعلانات يعطي أنظف نتيجة.',
    }),
    mobile: null,
    mobileHidden: true,
  },
  top_ticker: {
    label: '📣 الشريط العلوي المتحرك',
    desktop: null,
    mobile: null,
    textOnly: true,
  },
  mid_page: {
    label: '🖼 بانر منتصف الصفحة',
    ratioLabel: '21:5 ديسكتوب · 2:1 موبايل',
    desktop: size(1600, 381, {
      name: 'Desktop Mid-page Banner',
      note: 'يطابق نسبة الحاوية 21:5 من عرض 640px فأعلى.',
    }),
    mobile: size(800, 400, {
      name: 'Mobile Mid-page Banner',
      note: 'يطابق نسبة الحاوية 2:1 تحت 640px.',
    }),
  },
  category_spotlight: {
    label: '✨ بطاقات «اختر عالمك»',
    ratioLabel: '16:10',
    desktop: size(800, 500, {
      name: 'Desktop Spotlight Card',
      note: 'يطابق نسبة البطاقة 16:10 على كل المقاسات.',
    }),
    mobile: size(800, 500, { name: 'Mobile Spotlight Card' }),
  },
};

export function placementSpec(placement) {
  return AD_PLACEMENT_SPECS[normalizePlacement(placement)];
}

/* Background presets — the server only ever stores one of these keys, so no
   admin input can inject arbitrary CSS. Keep in sync with AD_BACKGROUNDS. */
export const AD_BG_CLASSES = {
  '': 'bg-gradient-to-bl from-card to-night',
  night: 'bg-gradient-to-b from-coal to-night',
  gold: 'bg-gradient-to-bl from-gold/[0.14] via-card to-night',
  royal: 'bg-gradient-to-bl from-indigo-500/[0.16] via-card to-night',
  emerald: 'bg-gradient-to-bl from-emerald-500/[0.14] via-card to-night',
  crimson: 'bg-gradient-to-bl from-red-500/[0.14] via-card to-night',
};

export function adBgClass(preset) {
  return AD_BG_CLASSES[preset] || AD_BG_CLASSES[''];
}

/* Content mode — mirror of the server's resolveContentMode. The public API
   already sends a resolved value; this fallback covers the admin API (raw
   documents) and any cached/legacy payload:
     image_only         → the artwork IS the ad (no overlay text, no shading)
     image_with_overlay → only explicitly entered fields are drawn */
export function resolveContentMode(ad = {}) {
  if (ad.contentMode === 'image_only' || ad.contentMode === 'image_with_overlay') {
    return ad.contentMode;
  }
  return ad.desktopImage || ad.mobileImage ? 'image_only' : 'image_with_overlay';
}

export const isImageOnly = (ad) => resolveContentMode(ad) === 'image_only';

/* Renders children as the ad's link target: internal paths via <LocaleLink>
   (keeps the /en prefix on the English tree), https URLs in a new tab, no
   link → plain wrapper. Anything else was already rejected server-side, but
   never render a non-https href anyway. */
export function AdLink({ href, className = '', children, ...rest }) {
  if (href && href.startsWith('/')) {
    return (
      <LocaleLink to={href} className={className} {...rest}>
        {children}
      </LocaleLink>
    );
  }
  if (href && href.startsWith('https://')) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className} {...rest}>
        {children}
      </a>
    );
  }
  return <div className={className}>{children}</div>;
}

/* Responsive ad image: mobile variant below sm, desktop above.
   fit modes:
     cover   (default) — fills the aspect-ratio-reserving parent, may crop
     contain           — fills the parent, whole artwork visible, no crop
     natural           — normal flow: the image keeps its own aspect ratio
                         and defines the element height (rail cards) */
const AD_IMG_FIT = {
  cover: 'h-full w-full object-cover',
  contain: 'h-full w-full object-contain',
  natural: 'block h-auto w-full',
};

export function AdPicture({ ad, eager = false, className = '', fit = 'cover' }) {
  const desktop = ad.desktopImage || ad.mobileImage;
  const mobile = ad.mobileImage || ad.desktopImage;
  if (!desktop) return null;
  return (
    <picture>
      {mobile !== desktop && <source media="(max-width: 640px)" srcSet={mobile} />}
      <img
        src={desktop}
        alt={ad.imageAlt || ad.title}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable="false"
        onError={(e) => {
          // Broken image → hide it; the preset background stays visible
          e.currentTarget.parentElement.style.display = 'none';
        }}
        className={`${AD_IMG_FIT[fit] || AD_IMG_FIT.cover} ${className}`}
      />
    </picture>
  );
}
