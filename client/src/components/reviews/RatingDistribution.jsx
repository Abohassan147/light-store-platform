import { useTranslation } from 'react-i18next';
import StarRating from '../StarRating';
import { distributionRows } from '../../lib/reviews';

/* Summary block: big blended average + 5→1 distribution bars of the real
   approved reviews. `average`/`count` come from the service payload (blended
   display figure); the bars come from the reviews endpoint. */
export default function RatingDistribution({ average = 0, count = 0, distribution, total = 0 }) {
  const { t } = useTranslation('services');
  const rows = distributionRows(distribution, total);

  return (
    <div className="grid gap-6 sm:grid-cols-[auto_1fr] sm:items-center">
      <div className="text-center">
        <p className="text-5xl font-black text-white" dir="ltr">
          {Number(average).toFixed(1)}
        </p>
        <StarRating value={average} size="md" className="mt-2" />
        <p className="mt-1.5 text-xs text-neutral-400">{t('reviews.count', { count })}</p>
      </div>

      <div className="space-y-1.5">
        {rows.map((row) => (
          <div key={row.stars} className="flex items-center gap-2.5 text-xs">
            <span className="w-7 shrink-0 text-neutral-400" dir="ltr">
              {row.stars} ★
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-gradient-to-l from-gold-dark to-gold transition-all"
                style={{ width: `${row.percent}%` }}
              />
            </div>
            <span className="w-8 shrink-0 text-end text-neutral-500" dir="ltr">
              {row.count}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
