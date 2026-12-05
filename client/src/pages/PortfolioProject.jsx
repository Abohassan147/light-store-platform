import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useSettings } from '../context/SettingsContext';
import Seo from '../components/Seo';
import { portfolioItemSeo, portfolioItemPath } from '../lib/seo';
import Loader from '../components/Loader';
import EmptyState from '../components/EmptyState';
import { formatDate } from '../lib/dates';
import { LocaleLink } from '../i18n/LocaleLink';
import {
  ExternalIcon,
  ArrowLeftIcon,
  ChevronRightIcon,
  ChevronLeftIcon,
  CloseIcon,
  SparklesIcon,
} from '../components/icons';

/* ------------------------------------------------------------------ */
/* Gallery + lightbox                                                  */
/* ------------------------------------------------------------------ */

function Lightbox({ images, index, onClose, onMove }) {
  const { t } = useTranslation('services');
  const current = images[index];

  const onKey = useCallback(
    (e) => {
      if (e.key === 'Escape') onClose();
      // RTL: ArrowRight = previous, ArrowLeft = next (matches reading order)
      if (e.key === 'ArrowRight') onMove(-1);
      if (e.key === 'ArrowLeft') onMove(1);
    },
    [onClose, onMove]
  );

  useEffect(() => {
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onKey]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={current.alt || t('project.lightboxAria')}
    >
      <button
        type="button"
        aria-label={t('project.closePreview')}
        onClick={onClose}
        className="absolute inset-0 bg-night/90 backdrop-blur-sm"
      />
      <figure className="relative max-h-full w-full max-w-4xl">
        <img
          src={current.url}
          alt={current.alt || ''}
          className="mx-auto max-h-[80vh] w-auto max-w-full rounded-2xl border border-white/10 object-contain shadow-2xl"
        />
        {images.length > 1 && (
          <figcaption className="mt-3 text-center text-xs text-neutral-400" dir="ltr">
            {index + 1} / {images.length}
          </figcaption>
        )}
      </figure>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('project.close')}
        className="absolute end-4 top-4 z-10 rounded-full border border-white/15 bg-night/80 p-2 text-neutral-300 transition hover:border-gold/40 hover:text-gold"
      >
        <CloseIcon className="h-5 w-5" />
      </button>
      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => onMove(-1)}
            aria-label={t('project.prevImage')}
            className="absolute start-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-white/15 bg-night/80 p-2.5 text-neutral-300 transition hover:border-gold/40 hover:text-gold"
          >
            <ChevronRightIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            aria-label={t('project.nextImage')}
            className="absolute end-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-white/15 bg-night/80 p-2.5 text-neutral-300 transition hover:border-gold/40 hover:text-gold"
          >
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
        </>
      )}
    </div>
  );
}

function Gallery({ images }) {
  const { t } = useTranslation('services');
  const [openAt, setOpenAt] = useState(-1);
  if (!images.length) return null;

  const move = (dir) =>
    setOpenAt((i) => (i + dir + images.length) % images.length);

  return (
    <section>
      <h2 className="mb-4 text-lg font-extrabold text-white">{t('project.galleryTitle')}</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {images.map((img, i) => (
          <button
            key={`${img.url}-${i}`}
            type="button"
            onClick={() => setOpenAt(i)}
            className="group relative aspect-[4/3] overflow-hidden rounded-2xl border border-white/5 bg-night transition hover:border-gold/30 hover:shadow-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold/60"
            aria-label={img.alt || t('project.imageOfProject', { number: i + 1 })}
          >
            <img
              src={img.url}
              alt={img.alt || ''}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
            />
            <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night/50 to-transparent opacity-0 transition group-hover:opacity-100" />
          </button>
        ))}
      </div>
      {openAt >= 0 && (
        <Lightbox images={images} index={openAt} onClose={() => setOpenAt(-1)} onMove={move} />
      )}
    </section>
  );
}

/* Long-text section — rendered ONLY when it has real content */
function TextSection({ icon, title, text }) {
  if (!String(text || '').trim()) return null;
  return (
    <section className="card !p-6">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold text-white">
        <span aria-hidden="true">{icon}</span>
        {title}
      </h2>
      <p className="whitespace-pre-line text-sm leading-relaxed text-neutral-300">{text}</p>
    </section>
  );
}

function RelatedCard({ item }) {
  return (
    <LocaleLink
      to={portfolioItemPath(item)}
      className="card-premium group block overflow-hidden !p-0"
    >
      {item.image ? (
        <div className="aspect-video overflow-hidden border-b border-white/5 bg-night">
          <img
            src={item.image}
            alt={item.imageAlt || item.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />
        </div>
      ) : (
        <div className="flex aspect-video items-center justify-center border-b border-white/5 bg-gradient-to-b from-coal to-night">
          <span className="icon-tile h-12 w-12 text-xl">✦</span>
        </div>
      )}
      <div className="p-4">
        {item.category && (
          <span className="mb-1.5 inline-block rounded-full bg-gold/10 px-2.5 py-0.5 text-[11px] font-bold text-gold">
            {item.category}
          </span>
        )}
        <h3 className="font-extrabold text-white transition group-hover:text-gold-light">
          {item.title}
        </h3>
      </div>
    </LocaleLink>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function PortfolioProject() {
  const { t } = useTranslation('services');
  const { slugOrId } = useParams();
  const { settings } = useSettings();
  const [project, setProject] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready | missing

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    api
      .get(`/portfolio/${encodeURIComponent(slugOrId)}`)
      .then(({ data }) => {
        if (!alive) return;
        setProject(data);
        setStatus('ready');
      })
      .catch(() => alive && setStatus('missing'));
    return () => {
      alive = false;
    };
  }, [slugOrId]);

  if (status === 'loading') return <Loader />;

  if (status === 'missing') {
    return (
      <div className="container-page py-16">
        <EmptyState
          icon="🔍"
          title={t('project.notFoundTitle')}
          description={t('project.notFoundDescription')}
          action={
            <LocaleLink to="/portfolio" className="btn-gold px-6 py-2 text-sm">
              {t('project.backToPortfolio')}
            </LocaleLink>
          }
        />
      </div>
    );
  }

  const summary = project.shortDescription || project.description;
  const body = project.fullDescription || (project.shortDescription ? project.description : '');
  const gallery = project.gallery || [];
  const related = (project.related || []).filter((r) => r._id !== project._id);
  const projectDate = project.projectDate
    ? formatDate(project.projectDate, { year: 'numeric', month: 'long' })
    : null;

  return (
    <div className="relative">
      <Seo seo={portfolioItemSeo(project, { settings })} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-96 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(212,175,55,0.08),transparent_70%)]" />

      <div className="container-page relative max-w-5xl py-10">
        {/* Breadcrumb / back */}
        <nav className="mb-6 text-sm" aria-label={t('project.breadcrumbAria')}>
          <LocaleLink
            to="/portfolio"
            className="inline-flex items-center gap-1.5 font-bold text-neutral-400 transition hover:text-gold"
          >
            <ChevronRightIcon className="h-4 w-4" />
            {t('project.portfolio')}
          </LocaleLink>
        </nav>

        {/* Hero */}
        <header className="mb-8">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {project.category && (
              <span className="badge bg-gold/10 text-gold ring-1 ring-gold/25">
                {project.category}
              </span>
            )}
            {project.featured && (
              <span className="badge bg-gradient-to-l from-gold-dark to-gold text-night">
                <SparklesIcon className="h-3.5 w-3.5" />
                {t('project.featuredBadge')}
              </span>
            )}
            {(project.tags || []).map((tag) => (
              <span key={tag} className="badge border border-white/10 text-neutral-400">
                #{tag}
              </span>
            ))}
          </div>
          <h1 className="text-3xl font-black text-white sm:text-4xl">{project.title}</h1>
          {summary && (
            <p className="mt-3 max-w-3xl text-base leading-relaxed text-neutral-400">{summary}</p>
          )}

          {/* Meta row — only fields the admin actually filled */}
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-neutral-500">
            {project.clientName && (
              <span>
                {t('project.client')} <span className="font-bold text-neutral-300">{project.clientName}</span>
              </span>
            )}
            {projectDate && (
              <span>
                {t('project.date')} <span className="font-bold text-neutral-300">{projectDate}</span>
              </span>
            )}
            {project.link && (
              <a
                href={project.link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-bold text-gold transition hover:text-gold-light"
              >
                <ExternalIcon />
                {t('project.visitProject')}
              </a>
            )}
          </div>
        </header>

        {/* Cover */}
        {project.image && (
          <div className="mb-10 overflow-hidden rounded-3xl border border-white/5 bg-night shadow-card-up">
            <img
              src={project.image}
              alt={project.imageAlt || project.title}
              className="max-h-[520px] w-full object-cover"
            />
          </div>
        )}

        <div className="space-y-10">
          {/* Main description */}
          {String(body || '').trim() && (
            <section>
              <h2 className="mb-3 text-lg font-extrabold text-white">{t('project.aboutProject')}</h2>
              <p className="max-w-3xl whitespace-pre-line leading-relaxed text-neutral-300">
                {body}
              </p>
            </section>
          )}

          <Gallery images={gallery} />

          {/* Challenge / solution / results — premium 3-up when present */}
          {(project.challenge || project.solution || project.results) && (
            <div className="grid gap-4 md:grid-cols-3">
              <TextSection icon="🎯" title={t('project.challenge')} text={project.challenge} />
              <TextSection icon="💡" title={t('project.solution')} text={project.solution} />
              <TextSection icon="📈" title={t('project.results')} text={project.results} />
            </div>
          )}

          {/* Technologies */}
          {(project.technologies || []).length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-extrabold text-white">{t('project.technologiesTitle')}</h2>
              <div className="flex flex-wrap gap-2">
                {project.technologies.map((tech) => (
                  <span
                    key={tech}
                    className="rounded-full border border-gold/20 bg-gold/5 px-4 py-1.5 text-sm font-bold text-gold"
                  >
                    {tech}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* CTA */}
          <div className="relative overflow-hidden rounded-3xl border border-gold/20 bg-gradient-to-b from-card to-night p-6 text-center sm:p-8">
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(212,175,55,0.08),transparent_70%)]" />
            <div className="relative">
              <h2 className="text-xl font-black text-white">{t('project.ctaTitle')}</h2>
              <p className="mx-auto mt-2 mb-5 max-w-md text-sm text-neutral-400">
                {t('project.ctaText')}
              </p>
              <LocaleLink to="/services" className="btn-gold px-8">
                {t('project.ctaButton')}
                <ArrowLeftIcon />
              </LocaleLink>
            </div>
          </div>

          {/* Related projects */}
          {related.length > 0 && (
            <section>
              <h2 className="mb-4 text-lg font-extrabold text-white">{t('project.relatedTitle')}</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {related.map((item) => (
                  <RelatedCard key={item._id} item={item} />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
