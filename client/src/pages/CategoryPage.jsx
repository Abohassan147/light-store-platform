import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { categorySeo, notFoundSeo, categoryMetaDescription } from '../lib/seo';
import ServiceCard from '../components/ServiceCard';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import CategoryIcon from '../components/CategoryIcon';
import { LocaleLink } from '../i18n/LocaleLink';

// Standalone, crawlable category archive: /categories/:slug
export default function CategoryPage() {
  const { t } = useTranslation('services');
  const { slug } = useParams();
  const { settings } = useSettings();
  const [categories, setCategories] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([api.get('/categories'), api.get('/services')])
      .then(([catRes, svcRes]) => {
        setCategories(Array.isArray(catRes.data) ? catRes.data : []);
        setServices(Array.isArray(svcRes.data) ? svcRes.data : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [slug]);

  const category = useMemo(
    () => categories.find((c) => c.slug === slug),
    [categories, slug]
  );
  const items = useMemo(
    () => services.filter((s) => s.category?.slug === slug),
    [services, slug]
  );

  if (loading) return <Loader className="py-32" />;

  if (!category) {
    return (
      <div className="container-page py-20">
        <Seo seo={notFoundSeo(`/categories/${slug}`)} />
        <EmptyState
          icon="🗂"
          title={t('categoryPage.notFoundTitle')}
          description={t('categoryPage.notFoundDescription')}
          action={
            <LocaleLink to="/categories" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('categoryPage.browseAllCategories')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page py-12">
      <Seo seo={categorySeo(category, items, { settings })} />

      <nav className="mb-8 text-sm text-neutral-500" aria-label={t('details.breadcrumbAria')}>
        <LocaleLink to="/" className="hover:text-gold">{t('details.home')}</LocaleLink>
        <span className="mx-2">/</span>
        <LocaleLink to="/services" className="hover:text-gold">{t('details.services')}</LocaleLink>
        <span className="mx-2">/</span>
        <span className="text-neutral-300">{category.name}</span>
      </nav>

      <header className="mb-10 text-center">
        <p className="section-kicker justify-center">{t('categoryPage.kicker')}</p>
        <h1 className="text-3xl font-black text-white sm:text-4xl">
          <CategoryIcon icon={category.icon} className="me-2 inline-block align-[-0.125em]" />
          <Trans
            t={t}
            i18nKey="categoryPage.title"
            values={{ name: category.name }}
            components={[<span className="gold-text" />]}
          />
        </h1>
        <p className="mx-auto mt-3 max-w-2xl leading-relaxed text-neutral-400">
          {category.description || categoryMetaDescription(category, items)}
        </p>
      </header>

      {items.length > 0 ? (
        <>
          <h2 className="sr-only">{t('categoryPage.srServices', { name: category.name })}</h2>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((service) => (
              <ServiceCard key={service._id} service={service} />
            ))}
          </div>
        </>
      ) : (
        <EmptyState
          icon="🧰"
          title={t('categoryPage.emptyTitle')}
          description={t('categoryPage.emptyDescription')}
          action={
            <LocaleLink to="/categories" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('categoryPage.browseAllCategories')}
            </LocaleLink>
          }
        />
      )}
    </div>
  );
}
