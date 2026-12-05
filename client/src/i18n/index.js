// i18next bootstrap — catalogs are bundled statically (two languages, small
// site: no HTTP backend, no async init, translations are ready before the
// first render). Arabic is the site default and the fallback for every key
// and for any admin-entered content without an English variant.
//
// The ACTIVE language is driven by the route (LocaleShell under / and /en in
// App.jsx) — the initial value here only covers the instant before the first
// shell effect runs, so it mirrors the same URL-prefix rule.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import arCommon from '../locales/ar/common.json';
import arHome from '../locales/ar/home.json';
import arServices from '../locales/ar/services.json';
import arCart from '../locales/ar/cart.json';
import arOrders from '../locales/ar/orders.json';
import arAccount from '../locales/ar/account.json';
import arPolicies from '../locales/ar/policies.json';
import arErrors from '../locales/ar/errors.json';
import enCommon from '../locales/en/common.json';
import enHome from '../locales/en/home.json';
import enServices from '../locales/en/services.json';
import enCart from '../locales/en/cart.json';
import enOrders from '../locales/en/orders.json';
import enAccount from '../locales/en/account.json';
import enPolicies from '../locales/en/policies.json';
import enErrors from '../locales/en/errors.json';

export const LOCALES = ['ar', 'en'];
export const DEFAULT_LOCALE = 'ar';

// The /en URL prefix is the source of truth for the active language.
export function localeFromPath(pathname = typeof window !== 'undefined' ? window.location.pathname : '/') {
  return pathname === '/en' || String(pathname).startsWith('/en/') ? 'en' : 'ar';
}

i18n.use(initReactI18next).init({
  lng: localeFromPath(),
  fallbackLng: DEFAULT_LOCALE,
  defaultNS: 'common',
  ns: ['common', 'home', 'services', 'cart', 'orders', 'account', 'policies', 'errors'],
  resources: {
    ar: {
      common: arCommon,
      home: arHome,
      services: arServices,
      cart: arCart,
      orders: arOrders,
      account: arAccount,
      policies: arPolicies,
      errors: arErrors,
    },
    en: {
      common: enCommon,
      home: enHome,
      services: enServices,
      cart: enCart,
      orders: enOrders,
      account: enAccount,
      policies: enPolicies,
      errors: enErrors,
    },
  },
  interpolation: { escapeValue: false }, // React already escapes
  returnEmptyString: false, // an empty English value falls back to Arabic
});

export default i18n;
