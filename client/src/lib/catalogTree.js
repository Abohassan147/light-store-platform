/* Section → category → product tree for the admin catalog browser.

   The admin panel exposed products as one flat list filtered by a <select> of
   categories, with no sign of which SECTION a category belonged to — so
   finding a product meant remembering which of ten categories it lived in.
   This builds the same hierarchy the storefront homepage uses, so the panel
   navigates the catalog the way the store is actually organised.

   Sections are `Category.group` strings (see server/models/Category.js) —
   denormalised names, not refs, so grouping is by exact trimmed name, the
   same rule as lib/homeCatalog.js and lib/serviceFilters.js.

   Pure: no React, no mutation of inputs. */

export const NO_SECTION = '__none__';

const categoryIdOf = (service) => {
  const category = service?.category;
  if (!category) return '';
  return String(typeof category === 'object' ? category._id ?? '' : category);
};

/* [{ key, name, categories: [{ ...category, productCount }], productCount }]

   Sections keep the admin's own category order (the API sorts by sortOrder),
   a section's position is its first category's position, and categories with
   no section are collected last under NO_SECTION — matching how the storefront
   renders them as standalone rows. */
export function buildCatalogTree(categories = [], services = []) {
  const cats = Array.isArray(categories) ? categories : [];
  const list = Array.isArray(services) ? services : [];

  const countByCategory = new Map();
  for (const service of list) {
    const id = categoryIdOf(service);
    if (!id) continue;
    countByCategory.set(id, (countByCategory.get(id) || 0) + 1);
  }

  const order = [];
  const index = new Map();

  for (const cat of cats) {
    if (!cat) continue;
    const name = String(cat.group || '').trim();
    const key = name || NO_SECTION;
    if (!index.has(key)) {
      const entry = { key, name, categories: [], productCount: 0 };
      index.set(key, entry);
      order.push(entry);
    }
    const productCount = countByCategory.get(String(cat._id)) || 0;
    index.get(key).categories.push({ ...cat, productCount });
    index.get(key).productCount += productCount;
  }

  // Sectionless last, as on the storefront
  return [...order.filter((e) => e.key !== NO_SECTION), ...order.filter((e) => e.key === NO_SECTION)];
}

/* Products with no category at all, or whose category was deleted.

   Without this they would be invisible in a browser that only lists products
   under a known category — the exact records most likely to need attention. */
export function orphanServices(categories = [], services = []) {
  const known = new Set((Array.isArray(categories) ? categories : []).map((c) => String(c?._id)));
  return (Array.isArray(services) ? services : []).filter((service) => {
    const id = categoryIdOf(service);
    return !id || !known.has(id);
  });
}

/* Services belonging to one category id. */
export function servicesInCategory(services = [], categoryId) {
  const wanted = String(categoryId || '');
  if (!wanted) return [];
  return (Array.isArray(services) ? services : []).filter(
    (service) => categoryIdOf(service) === wanted
  );
}

/* Services belonging to any category of one section. */
export function servicesInSection(tree = [], services = [], sectionKey) {
  const section = (Array.isArray(tree) ? tree : []).find((s) => s.key === sectionKey);
  if (!section) return [];
  const ids = new Set(section.categories.map((c) => String(c._id)));
  return (Array.isArray(services) ? services : []).filter((service) =>
    ids.has(categoryIdOf(service))
  );
}

/* Which section a category belongs to — used to restore the breadcrumb from a
   deep link that names only the category. */
export function sectionKeyOfCategory(categories = [], categoryId) {
  const cat = (Array.isArray(categories) ? categories : []).find(
    (c) => String(c?._id) === String(categoryId || '')
  );
  if (!cat) return '';
  return String(cat.group || '').trim() || NO_SECTION;
}
