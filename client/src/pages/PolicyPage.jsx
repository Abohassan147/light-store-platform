import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LocaleLink } from '../i18n/LocaleLink';
import api from '../api/axios';
import Seo from '../components/Seo';
import { policySeo } from '../lib/seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import { formatDate } from '../lib/dates';

// Display titles live in the policies catalog (titles.*); icons stay here
const pageIcons = {
  terms: '📜',
  refund: '💳',
  privacy: '🔒',
  'acceptable-use': '🛡️',
  support: '🛠️',
  cookies: '🍪',
};

// Public legal page — renders the active policy fetched from /api/policies/:key
export default function PolicyPage({ policyKey }) {
  const { t } = useTranslation('policies');
  const { pathname } = useLocation();
  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .get(`/policies/${policyKey}`)
      .then(({ data }) => setPolicy(data))
      .catch(() => setPolicy(null))
      .finally(() => setLoading(false));
    window.scrollTo(0, 0);
  }, [policyKey]);

  const icon = pageIcons[policyKey] || '📄';
  const title = pageIcons[policyKey] ? t(`titles.${policyKey}`) : '';

  if (loading) return <Loader className="py-32" />;

  if (!policy) {
    return (
      <div className="container-page py-20">
        <EmptyState
          icon="📄"
          title={t('unavailable.title')}
          description={t('unavailable.description')}
          action={
            <LocaleLink to="/contact" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('unavailable.contact')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page py-12">
      <Seo seo={policySeo(policy, pathname)} />
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-gold/20 bg-gold/5 text-3xl">
            {icon}
          </div>
          <h1 className="text-3xl font-black text-white sm:text-4xl">
            <span className="gold-text">{title}</span>
          </h1>
          <p className="mt-2 text-sm text-neutral-500" dir="ltr">
            {policy.title}
          </p>
        </div>

        <div className="card sm:!p-10">
          <div
            className="whitespace-pre-line text-start leading-relaxed text-neutral-300"
            dir="auto"
          >
            {policy.content}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-5 text-xs text-neutral-500">
            <span>
              {t('version')} <span className="font-bold text-gold" dir="ltr">v{policy.version}</span>
            </span>
            {policy.updatedAt && (
              <span>
                {t('lastUpdated')}{' '}
                {formatDate(policy.updatedAt, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
