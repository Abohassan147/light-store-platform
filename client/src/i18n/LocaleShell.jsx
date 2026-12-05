import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import i18n from './index';
import { setDateLocale } from '../lib/dates';
import { setSeoLocale } from '../lib/seo';
import { useSettings } from '../context/SettingsContext';

// Route-level locale boundary: the storefront tree renders once under
// path="/" (Arabic) and once under path="/en" (English) — see App.jsx. This
// shell owns everything that must follow the active locale: the i18next
// language, <html lang/dir> (the server injects the same pair on first
// paint; this keeps SPA navigation honest), the Latin font class, and the
// persisted choice the API/SEO layers read (localStorage for the X-Locale
// header, cookie for the server).
export default function LocaleShell({ locale }) {
  const { refresh } = useSettings();
  useEffect(() => {
    if (i18n.language !== locale) i18n.changeLanguage(locale);
    setDateLocale(locale);
    setSeoLocale(locale);
    const html = document.documentElement;
    // <html lang> still holding the other locale means this mount is an
    // in-app language switch (on a hard load the server injects the right
    // pair before first paint). Settings were fetched once at app start in
    // that other language — refetch them, now that the axios interceptor
    // already resolves X-Locale from the new URL.
    if (html.lang && html.lang !== locale) refresh();
    html.lang = locale;
    html.dir = locale === 'ar' ? 'rtl' : 'ltr';
    try {
      localStorage.setItem('ls_locale', locale);
      document.cookie = `ls_locale=${locale}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // Private mode — the route prefix still drives everything visible
    }
  }, [locale, refresh]);

  return <Outlet />;
}
