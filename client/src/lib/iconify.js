/* Iconify helpers — pure functions shared by the admin icon picker and by
   every place a stored icon is rendered.

   A category icon is stored as ONE string. Two shapes are valid:
     • an Iconify name  → "lucide:bot"  (rendered with <Icon icon="…" />)
     • anything else    → "🤖"          (legacy emoji, rendered as plain text)
   Nothing is bundled locally: names are resolved by @iconify/react at
   runtime from the public Iconify API. */

export const ICONIFY_API = 'https://api.iconify.design';

// How many results the search endpoint may return in one call
export const SEARCH_LIMIT = 128;

/* Collections offered first in the picker's dropdown — modern, well-drawn
   sets that cover almost every store category. */
export const FEATURED_COLLECTIONS = [
  'lucide',
  'mdi',
  'material-symbols',
  'solar',
  'tabler',
  'ph',
  'heroicons',
];

/* Shown before the admin types anything: a hand-picked shelf of icons that
   actually fit a digital-services store (Discord bots, gaming, accounts,
   design, subscriptions…). Costs zero requests. */
export const STARTER_ICONS = [
  'lucide:bot',
  'lucide:gamepad-2',
  'lucide:shopping-cart',
  'lucide:credit-card',
  'lucide:sparkles',
  'lucide:rocket',
  'lucide:shield-check',
  'lucide:crown',
  'lucide:zap',
  'lucide:gift',
  'lucide:users',
  'lucide:user-plus',
  'lucide:message-circle',
  'lucide:headphones',
  'lucide:palette',
  'lucide:brush',
  'lucide:code',
  'lucide:terminal',
  'lucide:globe',
  'lucide:server',
  'lucide:database',
  'lucide:cloud',
  'lucide:megaphone',
  'lucide:trending-up',
  'lucide:star',
  'lucide:heart',
  'lucide:tag',
  'lucide:package',
  'lucide:truck',
  'lucide:wrench',
  'mdi:discord',
  'mdi:youtube',
  'mdi:instagram',
  'mdi:whatsapp',
  'mdi:telegram',
  'mdi:facebook',
  'mdi:twitter',
  'mdi:tiktok',
  'mdi:spotify',
  'mdi:netflix',
  'mdi:microsoft-xbox',
  'mdi:sony-playstation',
  'mdi:steam',
  'mdi:robot-happy',
  'mdi:diamond-stone',
  'material-symbols:storefront',
  'material-symbols:videogame-asset',
  'material-symbols:design-services',
  'material-symbols:campaign',
  'material-symbols:support-agent',
  'solar:bolt-bold',
  'solar:wallet-bold',
  'solar:crown-bold',
  'solar:cart-large-bold',
  'tabler:brand-discord',
  'tabler:device-gamepad-2',
  'tabler:server-bolt',
  'ph:paint-brush-broad-bold',
  'ph:shopping-bag-bold',
  'heroicons:puzzle-piece-solid',
  'heroicons:film-solid',
  'heroicons:musical-note-solid',
];

/* An Iconify name is "prefix:name": lowercase letters/digits joined by dashes
   on both sides. Emoji, Arabic text and empty values never match, which is
   exactly how legacy icons keep rendering as text. */
const ICONIFY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isIconifyName(value) {
  return typeof value === 'string' && ICONIFY_NAME.test(value.trim());
}

// "lucide:bot" → { prefix: 'lucide', name: 'bot' }; null for emoji/empty
export function splitIconName(value) {
  if (!isIconifyName(value)) return null;
  const [prefix, name] = value.trim().split(':');
  return { prefix, name };
}

export function searchUrl(query, { prefix = '', limit = SEARCH_LIMIT } = {}) {
  const params = new URLSearchParams({ query: String(query).trim(), limit: String(limit) });
  if (prefix) params.set('prefix', prefix);
  return `${ICONIFY_API}/search?${params}`;
}

export function collectionsUrl() {
  return `${ICONIFY_API}/collections`;
}

// Every icon name of one collection — used to browse a set with no search text
export function collectionUrl(prefix) {
  return `${ICONIFY_API}/collection?prefix=${encodeURIComponent(prefix)}`;
}

export function cacheKey(query, prefix) {
  return `${prefix || '*'}::${String(query).trim().toLowerCase()}`;
}

// { icons: ['mdi:home', …] } → array of names (defensive: the API may omit it)
export function parseSearchResponse(data) {
  return Array.isArray(data?.icons) ? data.icons.filter(isIconifyName) : [];
}

/* A collection response lists names WITHOUT their prefix, split across
   `uncategorized` and `categories`. Flatten to full names, capped so a
   7000-icon set never floods the grid. */
export function parseCollectionResponse(data, prefix, limit = 200) {
  if (!data || !prefix) return [];
  const names = [
    ...(Array.isArray(data.uncategorized) ? data.uncategorized : []),
    ...Object.values(data.categories || {}).flatMap((list) =>
      Array.isArray(list) ? list : []
    ),
  ];
  const seen = new Set();
  const out = [];
  for (const name of names) {
    const full = `${prefix}:${name}`;
    if (seen.has(full) || !isIconifyName(full)) continue;
    seen.add(full);
    out.push(full);
    if (out.length >= limit) break;
  }
  return out;
}

/* The /collections map → a sorted dropdown list, featured sets first.
   [{ prefix, title, total }] */
export function parseCollections(data) {
  const entries = Object.entries(data || {}).map(([prefix, info]) => ({
    prefix,
    title: info?.name || prefix,
    total: info?.total || 0,
  }));
  const rank = (prefix) => {
    const i = FEATURED_COLLECTIONS.indexOf(prefix);
    return i === -1 ? FEATURED_COLLECTIONS.length : i;
  };
  return entries.sort(
    (a, b) => rank(a.prefix) - rank(b.prefix) || a.title.localeCompare(b.title)
  );
}
