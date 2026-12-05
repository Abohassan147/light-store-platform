import { useEffect } from 'react';
import i18n from '../../i18n';
import { setDateLocale } from '../../lib/dates';

/* The admin panel is Arabic-only by design (the team works in Arabic), but
   /admin/* lives OUTSIDE the storefront's LocaleShell — so <html dir/lang>
   kept whatever the last storefront page set. An admin browsing /en and then
   opening the panel got the whole Arabic UI mirrored left-to-right.

   This forces the document back to Arabic/RTL while inside the panel. The
   stored locale preference (localStorage/cookie) is deliberately NOT touched:
   returning to the storefront re-runs LocaleShell, which restores the
   customer-facing choice. */
export default function useAdminArabic() {
  useEffect(() => {
    const html = document.documentElement;
    html.lang = 'ar';
    html.dir = 'rtl';
    if (i18n.language !== 'ar') i18n.changeLanguage('ar');
    setDateLocale('ar');
  }, []);
}
