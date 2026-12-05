import { motion } from 'framer-motion';
import { useTranslation, Trans } from 'react-i18next';

const steps = [
  { icon: '🧭', key: 'choose' },
  { icon: '📝', key: 'details' },
  { icon: '⚙️', key: 'execute' },
  { icon: '🎁', key: 'deliver' },
];

/* Four-step timeline with a subtle connecting line — light one-time reveal */
export default function HowItWorks() {
  const { t } = useTranslation('home');
  return (
    <section>
      <div className="mb-6 text-center">
        <p className="section-kicker justify-center !mb-2">{t('how.kicker')}</p>
        <h2 className="section-title">
          <Trans t={t} i18nKey="how.title" components={{ gold: <span className="gold-text" /> }} />
        </h2>
      </div>
      <div className="relative grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {/* Connecting line behind the step tiles (desktop) */}
        <div className="pointer-events-none absolute inset-x-12 top-8 hidden h-px bg-gradient-to-l from-transparent via-gold/30 to-transparent lg:block" />
        {steps.map((step, i) => (
          <motion.div
            key={step.key}
            initial={{ opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-40px' }}
            transition={{ duration: 0.35, delay: i * 0.08 }}
            className="relative flex flex-col items-center gap-3 text-center"
          >
            <div className="relative">
              <span className="icon-tile h-14 w-14 bg-night text-2xl">{step.icon}</span>
              <span className="absolute -bottom-1 -end-1 flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-l from-gold-dark to-gold text-[11px] font-black text-night">
                {i + 1}
              </span>
            </div>
            <h3 className="font-extrabold text-white">{t(`how.steps.${step.key}.title`)}</h3>
            <p className="max-w-[220px] text-sm leading-relaxed text-neutral-400">
              {t(`how.steps.${step.key}.text`)}
            </p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}
