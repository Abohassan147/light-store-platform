import { useEffect, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { categoriesIndexSeo } from '../lib/seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import CategoryIcon from '../components/CategoryIcon';
import { LocaleLink } from '../i18n/LocaleLink';

// Crawlable index of every public category → /categories
export default function Categories() {
  const { t } = useTranslation('services');
  const { settings } = useSettings();
  const [categories, setCategories] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.get('/categories'), api.get('/services')])
      .then(([catRes, svcRes]) => {
        setCategories(Array.isArray(catRes.data) ? catRes.data : []);
        setServices(Array.isArray(svcRes.data) ? svcRes.data : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const countBySlug = useMemo(() => {
    const counts = {};
    for (const s of services) {
      const slug = s.category?.slug;
      if (slug) counts[slug] = (counts[slug] || 0) + 1;
    }
    return counts;
  }, [services]);

  return (
    <div className="relative">
      <Seo seo={categoriesIndexSeo({ settings })} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative py-12">
        <div className="mb-10 text-center">
          <p className="section-kicker justify-center">{t('categories.kicker')}</p>
          <h1 className="text-3xl font-black text-white sm:text-4xl">
            <Trans t={t} i18nKey="categories.title" components={[<span className="gold-text" />]} />
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-neutral-400">
            {t('categories.subtitle')}
          </p>
        </div>

        {loading ? (
          <Loader />
        ) : categories.length > 0 ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((cat) => (
              <LocaleLink
                key={cat._id}
                to={`/categories/${cat.slug}`}
                className="card-premium group flex items-center gap-4 transition hover:border-gold/40"
              >
                <span className="icon-tile h-14 w-14 shrink-0 text-2xl transition group-hover:border-gold/40 group-hover:shadow-gold">
                  <CategoryIcon icon={cat.icon} fallback="✦" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate font-extrabold text-white transition group-hover:text-gold-light">
                    {cat.name}
                  </h2>
                  {cat.description ? (
                    <p className="mt-1 line-clamp-2 text-sm text-neutral-400">{cat.description}</p>
                  ) : (
                    <p className="mt-1 text-sm text-neutral-500">
                      {t('categories.serviceCount', { count: countBySlug[cat.slug] || 0 })}
                    </p>
                  )}
                </div>
              </LocaleLink>
            ))}
          </div>
        ) : (
          <EmptyState
            icon="🗂"
            title={t('categories.emptyTitle')}
            description={t('categories.emptyDescription')}
            action={
              <LocaleLink to="/services" className="btn-gold mt-2 px-6 py-2 text-sm">
                {t('categories.browseAll')}
              </LocaleLink>
            }
          />
        )}
      </div>
    </div>
  );
}
