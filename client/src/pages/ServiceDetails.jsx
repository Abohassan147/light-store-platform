import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { serviceSeo, notFoundSeo } from '../lib/seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import ServiceCard from '../components/ServiceCard';
import AvailabilityBadge from '../components/AvailabilityBadge';
import OrderButton from '../components/OrderButton';
import AddToCartButton from '../components/AddToCartButton';
import PriceTag from '../components/PriceTag';
import { formatDate } from '../lib/dates';
import StarRating from '../components/StarRating';
import StockBadge from '../components/StockBadge';
import SoldCounter from '../components/SoldCounter';
import ReviewsSection from '../components/reviews/ReviewsSection';
import { LocaleLink } from '../i18n/LocaleLink';
import { CheckIcon, ClockIcon, TagIcon } from '../components/icons';

// Above this many characters the description starts collapsed behind
// "اقرأ المزيد" — short descriptions never get the fold at all
const DESCRIPTION_FOLD_CHARS = 500;

/* Collapsible long description: max-height clamp + fade-out gradient while
   folded. Pure presentation — the full text is always in the DOM (SEO reads
   the server-rendered HTML anyway). */
function CollapsibleDescription({ text }) {
  const { t } = useTranslation('services');
  const isLong = text.length > DESCRIPTION_FOLD_CHARS;
  const [expanded, setExpanded] = useState(false);
  const folded = isLong && !expanded;

  return (
    <div className="mb-8">
      <div className={`relative ${folded ? 'max-h-48 overflow-hidden' : ''}`}>
        <p className="whitespace-pre-line leading-loose text-neutral-300">{text}</p>
        {folded && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-coal to-transparent" />
        )}
      </div>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 text-sm font-bold text-gold transition hover:text-gold-light"
        >
          {expanded ? t('details.showLess') : t('details.readMore')}
        </button>
      )}
    </div>
  );
}

export default function ServiceDetails() {
  const { t } = useTranslation('services');
  const { slug } = useParams();
  const { settings } = useSettings();
  const [service, setService] = useState(null);
  const [related, setRelated] = useState([]);
  const [loading, setLoading] = useState(true);

  // Tag chips derive from the comma-separated seoKeywords the model already
  // stores — zero schema change; each chip links to the services search
  const tags = useMemo(
    () =>
      String(service?.seoKeywords || '')
        .split(/[,،]/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8),
    [service?.seoKeywords]
  );

  useEffect(() => {
    setLoading(true);
    setRelated([]);
    api
      .get(`/services/${slug}`)
      .then(({ data }) => setService(data))
      .catch(() => setService(null))
      .finally(() => setLoading(false));
  }, [slug]);

  // Related services from the same category (crawlable internal links) — a
  // best-effort side fetch that never blocks the main service view.
  useEffect(() => {
    const categorySlug = service?.category?.slug;
    if (!categorySlug) return;
    api
      .get('/services')
      .then(({ data }) => {
        const list = (Array.isArray(data) ? data : [])
          .filter((s) => s.category?.slug === categorySlug && s.slug !== service.slug)
          .slice(0, 3);
        setRelated(list);
      })
      .catch(() => {});
  }, [service?.category?.slug, service?.slug]);

  if (loading) return <Loader className="py-32" />;

  if (!service) {
    return (
      <div className="container-page py-20">
        <Seo seo={notFoundSeo(`/services/${slug}`)} />
        <EmptyState
          icon="❓"
          title={t('details.notFoundTitle')}
          description={t('details.notFoundDescription')}
          action={
            <LocaleLink to="/services" className="btn-gold mt-2 px-6 py-2 text-sm">
              {t('details.browseAll')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  return (
    <div className="container-page py-12">
      <Seo seo={serviceSeo(service, { settings })} />
      <nav className="mb-8 text-sm text-neutral-500" aria-label={t('details.breadcrumbAria')}>
        <LocaleLink to="/" className="hover:text-gold">{t('details.home')}</LocaleLink>
        <span className="mx-2">/</span>
        <LocaleLink to="/services" className="hover:text-gold">{t('details.services')}</LocaleLink>
        {service.category?.slug && (
          <>
            <span className="mx-2">/</span>
            <LocaleLink to={`/categories/${service.category.slug}`} className="hover:text-gold">
              {service.category.name}
            </LocaleLink>
          </>
        )}
        <span className="mx-2">/</span>
        <span className="text-neutral-300">{service.title}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Main content */}
        <div className="lg:col-span-2">
          {service.category?.name && (
            <span className="mb-3 inline-block rounded-full bg-gold/10 px-4 py-1 text-sm font-bold text-gold">
              {service.category.name}
            </span>
          )}
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-black text-white sm:text-4xl">{service.title}</h1>
            <AvailabilityBadge service={service} />
            {/* Sold out is already what AvailabilityBadge says — the stock
                badge only adds the low-stock count here */}
            {service.stock?.inStock && <StockBadge stock={service.stock} />}
          </div>

          {/* Social proof row — each half appears only when it has data */}
          {(service.rating?.count > 0 || service.soldTotal > 0) && (
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {service.rating?.count > 0 && (
                <a
                  href="#reviews"
                  className="inline-flex items-center gap-1.5 transition hover:opacity-80"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  <StarRating value={service.rating.average} size="md" />
                  <span className="text-sm font-bold text-white" dir="ltr">
                    {service.rating.average}
                  </span>
                  <span className="text-sm text-neutral-400 underline-offset-4 hover:underline">
                    ({t('reviews.count', { count: service.rating.count })})
                  </span>
                </a>
              )}
              <SoldCounter soldTotal={service.soldTotal} className="!text-sm" />
            </div>
          )}

          {service.image && (
            <img
              src={service.image}
              alt={
                service.imageAlt ||
                t('details.imageAltFallback', {
                  title: service.title,
                  category: service.category?.name || t('details.digitalService'),
                })
              }
              width="800"
              height="600"
              className="mb-6 aspect-[4/3] w-full rounded-2xl border border-gold/10 bg-night object-contain object-center shadow-card-up"
              loading="eager"
              fetchpriority="high"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          )}

          <h2 className="mb-3 text-xl font-extrabold text-white">
            <Trans t={t} i18nKey="details.descriptionTitle" components={[<span className="gold-text" />]} />
          </h2>
          <CollapsibleDescription text={service.fullDescription || service.shortDescription} />

          {tags.length > 0 && (
            <div className="-mt-4 mb-8 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <LocaleLink
                  key={tag}
                  to={`/services?q=${encodeURIComponent(tag)}`}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-xs font-bold text-neutral-400 transition hover:border-gold/40 hover:bg-gold/5 hover:text-gold"
                >
                  #{tag}
                </LocaleLink>
              ))}
            </div>
          )}

          {service.features?.length > 0 && (
            <div className="mb-8">
              <h2 className="mb-4 text-xl font-extrabold text-white">
                <Trans t={t} i18nKey="details.featuresTitle" components={[<span className="gold-text" />]} />
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {service.features.map((feature, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm text-neutral-300">
                    <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {service.requirements?.length > 0 && (
            <div>
              <h2 className="mb-4 text-xl font-extrabold text-white">{t('details.requirementsTitle')}</h2>
              <ul className="space-y-2.5">
                {service.requirements.map((req, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm text-neutral-400">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
                    {req}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Renders nothing when there are no reviews and the viewer can't
              add one — the page then looks exactly as before */}
          <ReviewsSection service={service} />
        </div>

        {/* Order sidebar */}
        <aside>
          <div className="card sticky top-24 !border-gold/15">
            <h3 className="mb-5 text-lg font-extrabold text-white">{t('details.orderDetails')}</h3>
            <dl className="mb-6 space-y-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-neutral-400">
                  <TagIcon /> {t('details.price')}
                </dt>
                <dd className="text-end font-black text-gold">
                  <PriceTag service={service} />
                </dd>
              </div>
              {service.discountInfo?.active && service.discountInfo.endsAt && (
                <p className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">
                  {t('details.offerUntil', {
                    date: formatDate(service.discountInfo.endsAt, {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    }),
                  })}
                </p>
              )}
              {service.deliveryTime && (
                <div className="flex items-center justify-between">
                  <dt className="flex items-center gap-2 text-neutral-400">
                    <ClockIcon /> {t('details.deliveryTime')}
                  </dt>
                  <dd className="font-bold text-white">{service.deliveryTime}</dd>
                </div>
              )}
              <div className="flex items-center justify-between">
                <dt className="text-neutral-400">{t('details.status')}</dt>
                <dd><AvailabilityBadge service={service} /></dd>
              </div>
              {/* The exact remaining number only exists in the payload when
                  it dropped below the low-stock threshold */}
              {service.stock?.enabled && service.stock.remaining != null && service.stock.inStock && (
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-400">{t('details.remaining')}</dt>
                  <dd>
                    <StockBadge stock={service.stock} />
                  </dd>
                </div>
              )}
            </dl>
            {/* Next-step hint — driven by the server's payable flag so the
                sidebar never promises a payment path the API won't honor */}
            {service.payable === true ? (
              <p className="mb-4 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-400">
                {t('details.payableHint')}
              </p>
            ) : service.priceType === 'starts_from' ? (
              <p className="mb-4 rounded-lg border border-gold/15 bg-gold/5 px-3 py-2 text-xs leading-relaxed text-gold-light">
                {t('details.startsFromHint')}
              </p>
            ) : (
              <p className="mb-4 rounded-lg border border-gold/15 bg-gold/5 px-3 py-2 text-xs text-gold-light">
                {t('details.quoteHint')}
              </p>
            )}
            {/* purchasable = the admin switch AND the stock, derived by the
                API; ?? keeps pre-deploy cached payloads working unchanged */}
            <OrderButton
              service={service}
              available={service.purchasable ?? service.available}
              unavailableLabel={
                service.available && service.stock?.enabled && !service.stock.inStock
                  ? t('card.soldOut')
                  : t('card.unavailable')
              }
            />
            {/* Buying one thing directly is still the fastest path, so the
                cart is offered ALONGSIDE it — and only for payable services,
                since a cart charges a single Stripe session. */}
            {(service.purchasable ?? service.available) && service.payable && (
              <AddToCartButton service={service} className="btn-outline w-full text-sm" />
            )}
            <p className="mt-3 text-center text-xs text-neutral-500">
              {t('details.loginHint')}
            </p>
          </div>
        </aside>
      </div>

      {related.length > 0 && (
        <section className="mt-14">
          <div className="mb-6">
            <h2 className="text-xl font-extrabold text-white">
              <Trans t={t} i18nKey="details.relatedTitle" components={[<span className="gold-text" />]} />
            </h2>
            <p className="mt-1 text-sm text-neutral-400">
              {t('details.relatedSubtitle', { category: service.category?.name })}
            </p>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((s) => (
              <ServiceCard key={s._id} service={s} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
