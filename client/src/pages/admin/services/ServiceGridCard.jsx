import AvailabilityBadge from '../../../components/AvailabilityBadge';
import Ico from '../../../components/admin/Ico';
import { derivedPriceLabel, servicePricingIssue } from '../../../lib/serviceForm';

/* Product card for the grid view.

   object-cover is HONEST here: the storefront's ServiceCard really does crop
   product images to 16:9. (The section/category banners are the ones that
   render uncropped — those use AspectPreview instead.) */

export default function ServiceGridCard({
  service,
  selected = false,
  onToggleSelect,
  onEdit,
  onToggleField,
  onDelete,
}) {
  const issue = servicePricingIssue(service);

  return (
    <div
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-card transition ${
        selected ? 'border-gold/60 shadow-gold' : 'border-white/5 hover:border-gold/30'
      }`}
    >
      <label className="absolute start-3 top-3 z-10 cursor-pointer">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onToggleSelect?.(service, e.nativeEvent)}
          className="h-4 w-4 accent-gold"
        />
        <span className="sr-only">تحديد {service.title}</span>
      </label>

      <button
        type="button"
        onClick={() => onEdit?.(service)}
        className="block aspect-video w-full overflow-hidden bg-night text-start"
      >
        {service.image ? (
          <img
            src={service.image}
            alt={service.imageAlt || service.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-2xl text-gold/30">
            <Ico name="placeholder" />
          </span>
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {service.featured && (
            <span className="badge-gold">
              <Ico name="featured" /> مميّز
            </span>
          )}
          {service.discount?.enabled && (
            <span className="badge-danger">
              <Ico name="discount" /> خصم
            </span>
          )}
          {issue && (
            <span className="badge-warn" title={issue}>
              <Ico name="warning" /> تسعير
            </span>
          )}
          <AvailabilityBadge available={service.available} />
        </div>

        <button
          type="button"
          onClick={() => onEdit?.(service)}
          className="mb-1 block text-start font-bold text-white transition hover:text-gold"
        >
          {service.title}
        </button>

        <p className="mb-3 truncate text-xs text-neutral-500">
          {service.category?.name || 'بلا تصنيف'} ·{' '}
          <span dir="ltr">{derivedPriceLabel(service)}</span>
        </p>

        <div className="mt-auto flex flex-wrap gap-1.5">
          <button type="button" className="btn-ghost" onClick={() => onToggleField?.(service, 'availability')}>
            {service.available ? 'إيقاف' : 'تفعيل'}
          </button>
          <button type="button" className="btn-ghost" onClick={() => onToggleField?.(service, 'featured')}>
            {service.featured ? 'إزالة التمييز' : 'تمييز'}
          </button>
          <button type="button" className="btn-ghost" onClick={() => onEdit?.(service)}>
            تعديل
          </button>
          <button type="button" className="btn-danger" onClick={() => onDelete?.(service)}>
            حذف
          </button>
        </div>
      </div>
    </div>
  );
}
