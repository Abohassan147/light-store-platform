import { Icon } from '@iconify/react';

/* The admin panel's icon vocabulary.

   Every glyph in the panel used to be a literal emoji pasted into JSX — ⭐ for
   featured, 🔥 for a discount, ✦ for a missing image, ⬆ for upload. Emoji are
   drawn by the OS font, so they arrived at different weights and sizes on
   every machine, ignored the surrounding text colour, and rendered as tofu
   boxes wherever the font lacked them. They also read aloud as "star" or
   "fire" to a screen reader, which is meaningless next to the Arabic label.

   Names are semantic (`featured`, `discount`) rather than visual, so swapping
   the underlying icon set is one edit here. Icons inherit currentColor and are
   sized in em, so they follow the text-* class around them exactly as the
   emoji did.

   Decorative by default: the panel always pairs an icon with a word, so the
   icon must not be announced twice. Pass `label` only when the icon is the
   ONLY thing carrying the meaning. */

const ICONS = {
  // status
  featured: 'lucide:star',
  discount: 'lucide:flame',
  warning: 'lucide:alert-triangle',
  success: 'lucide:check',
  info: 'lucide:info',
  error: 'lucide:alert-circle',
  tip: 'lucide:lightbulb',
  // media
  placeholder: 'lucide:image-off',
  upload: 'lucide:upload',
  replace: 'lucide:refresh-cw',
  attach: 'lucide:paperclip',
  // navigation / actions
  copy: 'lucide:copy',
  check: 'lucide:check',
  up: 'lucide:chevron-up',
  down: 'lucide:chevron-down',
  search: 'lucide:search',
  logout: 'lucide:log-out',
  // empty states
  emptyProducts: 'lucide:package-open',
  emptyCategories: 'lucide:folder-open',
  emptySearch: 'lucide:search-x',
  emptyCoupons: 'lucide:ticket',
};

export default function Ico({ name, className = '', label = '' }) {
  const icon = ICONS[name];
  if (!icon) return null;

  return (
    <Icon
      icon={icon}
      className={className}
      // An icon next to its own label would otherwise be read twice
      aria-hidden={label ? undefined : 'true'}
      aria-label={label || undefined}
      role={label ? 'img' : undefined}
    />
  );
}

export { ICONS };
