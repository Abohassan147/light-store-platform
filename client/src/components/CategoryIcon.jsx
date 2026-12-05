import { Icon } from '@iconify/react';
import { isIconifyName } from '../lib/iconify';

/* Renders whatever a category (or any card) has stored in `icon`.

   New icons are Iconify names picked in the admin panel ("lucide:bot") and
   render as a real SVG; icons saved before the picker existed are emoji and
   keep rendering as text — nothing to migrate. The SVG is sized 1em, so it
   inherits the surrounding text-* class exactly like the emoji did.

   `fallback` is what shows when the category has no icon at all. */
export default function CategoryIcon({ icon, className = '', fallback = null }) {
  const value = typeof icon === 'string' ? icon.trim() : '';
  if (!value) return fallback === null ? null : <span className={className}>{fallback}</span>;

  if (isIconifyName(value)) {
    return <Icon icon={value} className={className} aria-hidden="true" />;
  }
  return (
    <span className={className} aria-hidden="true">
      {value}
    </span>
  );
}
