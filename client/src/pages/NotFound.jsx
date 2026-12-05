import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../i18n/LocaleLink';
import Seo from '../components/Seo';
import { notFoundSeo } from '../lib/seo';

export default function NotFound() {
  const { t } = useTranslation('policies');
  const { pathname } = useLocation();
  return (
    <div className="container-page flex flex-col items-center gap-4 py-32 text-center">
      <Seo seo={notFoundSeo(pathname)} />
      <span className="text-6xl font-black gold-text">404</span>
      <h1 className="text-2xl font-extrabold text-white">{t('notFound.title')}</h1>
      <p className="text-neutral-400">{t('notFound.description')}</p>
      <LocaleLink to="/" className="btn-gold mt-2 px-8">
        {t('notFound.backHome')}
      </LocaleLink>
    </div>
  );
}
