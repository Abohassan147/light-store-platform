import { useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { LocaleLink } from '../../i18n/LocaleLink';
import { ArrowLeftIcon, ExternalIcon } from '../icons';

function ShowcaseCard({ item, large = false }) {
  const { t } = useTranslation('home');
  const [failed, setFailed] = useState(false);
  const showImage = item.image && !failed;
  const external = item.link && item.link.startsWith('https://');

  const inner = (
    <>
      <div className="absolute inset-0">
        {showImage ? (
          <img
            src={item.image}
            alt={item.imageAlt || item.title}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-full w-full bg-night object-contain object-center transition duration-700 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-coal to-night">
            <span className="icon-tile h-14 w-14 text-2xl">🖼</span>
          </div>
        )}
      </div>
      <div className="absolute inset-0 bg-gradient-to-t from-night/95 via-night/40 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-5">
        {item.category && (
          <span className="inline-flex w-fit rounded-full border border-gold/20 bg-night/60 px-2.5 py-0.5 text-[10px] font-bold text-gold backdrop-blur-sm">
            {item.category}
          </span>
        )}
        <h3 className={`font-black text-white drop-shadow ${large ? 'text-xl sm:text-2xl' : 'text-base'}`}>
          {item.title}
        </h3>
        {item.description && (
          <p className={`text-neutral-300 ${large ? 'line-clamp-2 text-sm' : 'line-clamp-1 text-xs'}`}>
            {item.description}
          </p>
        )}
        <span className="mt-1 inline-flex w-fit items-center gap-1.5 text-xs font-bold text-gold transition group-hover:text-gold-light">
          {t('portfolio.view')}
          {external ? <ExternalIcon className="h-3 w-3" /> : <ArrowLeftIcon className="h-3 w-3" />}
        </span>
      </div>
    </>
  );

  const className = `group relative block overflow-hidden rounded-3xl border border-white/5 transition-all duration-300 hover:border-gold/25 hover:shadow-gold ${
    large ? 'aspect-[16/10] lg:aspect-auto lg:h-full lg:min-h-[320px]' : 'aspect-[16/10]'
  }`;

  return external ? (
    <a href={item.link} target="_blank" rel="noopener noreferrer" className={className}>
      {inner}
    </a>
  ) : (
    <LocaleLink to="/portfolio" className={className}>
      {inner}
    </LocaleLink>
  );
}

/* Real portfolio items in a varied layout: one large lead card + a grid of
   smaller ones. Hidden entirely when there is no portfolio data. */
export default function PortfolioShowcase({ items }) {
  const { t } = useTranslation('home');
  if (!items.length) return null;
  const [lead, ...rest] = items.slice(0, 5);

  return (
    <section>
      <div className="mb-6 flex items-end justify-between">
        <div>
          <p className="section-kicker !mb-1.5">{t('portfolio.kicker')}</p>
          <h2 className="section-title">
            <Trans t={t} i18nKey="portfolio.title" components={{ gold: <span className="gold-text" /> }} />
          </h2>
        </div>
        <LocaleLink
          to="/portfolio"
          className="flex items-center gap-1.5 text-sm font-bold text-gold hover:text-gold-light"
        >
          {t('portfolio.all')}
          <ArrowLeftIcon />
        </LocaleLink>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ShowcaseCard item={lead} large />
        {rest.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {rest.map((item) => (
              <ShowcaseCard key={item._id} item={item} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
