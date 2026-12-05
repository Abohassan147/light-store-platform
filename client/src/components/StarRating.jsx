import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StarIcon } from './icons';

/* Gold star row — the one way stars are drawn anywhere in the storefront.

   Display mode (default): renders `value` (0–5, fractions fine) as a row of
   five stars; the fractional star is a filled star width-clipped over the
   outline (inset-inline-start so the clip follows RTL correctly).

   Interactive mode (`onChange` given): five buttons, keyboard-focusable, used
   by the review form. No half stars there — customers pick whole values. */

const SIZES = {
  sm: 'h-3.5 w-3.5',
  md: 'h-5 w-5',
  lg: 'h-6 w-6',
};

export default function StarRating({ value = 0, size = 'sm', onChange, className = '' }) {
  const { t } = useTranslation('common');
  const [hovered, setHovered] = useState(0);
  const starClass = SIZES[size] || SIZES.sm;
  const rating = Math.min(5, Math.max(0, Number(value) || 0));

  if (typeof onChange === 'function') {
    const shown = hovered || rating;
    return (
      <div className={`inline-flex items-center gap-0.5 ${className}`} role="radiogroup" aria-label={t('rating.label')}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={rating === star}
            aria-label={t('rating.starOf', { star })}
            onClick={() => onChange(star)}
            onMouseEnter={() => setHovered(star)}
            onMouseLeave={() => setHovered(0)}
            onFocus={() => setHovered(star)}
            onBlur={() => setHovered(0)}
            className="text-gold transition-transform hover:scale-110"
          >
            <StarIcon className={starClass} filled={star <= shown} />
          </button>
        ))}
      </div>
    );
  }

  return (
    <span className={`inline-flex items-center gap-0.5 text-gold ${className}`} aria-label={t('rating.valueOf', { rating })}>
      {[1, 2, 3, 4, 5].map((star) => {
        const fillRatio = Math.min(1, Math.max(0, rating - (star - 1)));
        if (fillRatio >= 1) return <StarIcon key={star} className={starClass} filled />;
        if (fillRatio <= 0) {
          return <StarIcon key={star} className={`${starClass} opacity-50`} filled={false} />;
        }
        // Fractional star: filled star clipped to the rating's share of the
        // width, over the outline. Logical inset → the clip tracks RTL.
        return (
          <span key={star} className={`relative ${starClass}`}>
            <StarIcon className={`${starClass} opacity-50`} filled={false} />
            <span
              className="absolute inset-y-0 start-0 overflow-hidden"
              style={{ width: `${fillRatio * 100}%` }}
            >
              <StarIcon className={starClass} filled />
            </span>
          </span>
        );
      })}
    </span>
  );
}
