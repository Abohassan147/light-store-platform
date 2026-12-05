import { forwardRef } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// Locale-aware navigation. Storefront links are written with their bare
// Arabic-default paths ('/services/x'); these helpers prefix '/en' when the
// English tree is active so in-app navigation never drops the language.
// Admin routes are NOT locale-prefixed — pass them through untouched.

export function useLocale() {
  const { i18n } = useTranslation();
  return i18n.language === 'en' ? 'en' : 'ar';
}

export function localizePath(to, locale) {
  if (locale !== 'en') return to;
  if (typeof to !== 'string') return to; // object form: caller localizes pathname itself
  if (to.startsWith('/admin')) return to;
  if (to === '/en' || to.startsWith('/en/')) return to;
  if (!to.startsWith('/')) return to; // relative link — already inside the tree
  return to === '/' ? '/en' : `/en${to}`;
}

export function useLocalePath() {
  const locale = useLocale();
  return (to) => localizePath(to, locale);
}

export function useLocaleNavigate() {
  const navigate = useNavigate();
  const toPath = useLocalePath();
  return (to, options) => navigate(typeof to === 'number' ? to : toPath(to), options);
}

export const LocaleLink = forwardRef(function LocaleLink({ to, ...props }, ref) {
  const toPath = useLocalePath();
  return <Link ref={ref} to={toPath(to)} {...props} />;
});

export const LocaleNavLink = forwardRef(function LocaleNavLink({ to, ...props }, ref) {
  const toPath = useLocalePath();
  return <NavLink ref={ref} to={toPath(to)} {...props} />;
});
