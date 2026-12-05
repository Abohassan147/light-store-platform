// Client face of the shared SEO module (shared/seo.js). The pure builders
// take an explicit `locale`; pages never pass one — this wrapper injects the
// ACTIVE locale, pushed in by LocaleShell via setSeoLocale (same pattern as
// lib/dates.js: no i18n import here, so node:test can import this file
// without dragging the i18next/JSON stack along).
import * as shared from '../../../shared/seo.js';

export * from '../../../shared/seo.js';

let activeLocale = 'ar'; // Arabic site default

export function setSeoLocale(locale) {
  activeLocale = locale === 'en' ? 'en' : 'ar';
}

const opts = (o = {}) => ({ locale: activeLocale, ...o });

export const homeSeo = (o) => shared.homeSeo(opts(o));
export const servicesSeo = (o) => shared.servicesSeo(opts(o));
export const sectionSeo = (group, o) => shared.sectionSeo(group, opts(o));
export const serviceSeo = (service, o) => shared.serviceSeo(service, opts(o));
export const categorySeo = (category, services, o) => shared.categorySeo(category, services, opts(o));
export const categoriesIndexSeo = (o) => shared.categoriesIndexSeo(opts(o));
export const portfolioSeo = (o) => shared.portfolioSeo(opts(o));
export const portfolioItemSeo = (item, o) => shared.portfolioItemSeo(item, opts(o));
export const contactSeo = (o) => shared.contactSeo(opts(o));
export const policySeo = (policy, path, o) => shared.policySeo(policy, path, opts(o));
export const noindexSeo = (path, title) => shared.noindexSeo(path, title, opts());
export const notFoundSeo = (path) => shared.notFoundSeo(path, opts());
