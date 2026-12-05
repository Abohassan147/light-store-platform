import AvailabilityBadge from '../../../components/AvailabilityBadge';
import Ico from '../../../components/admin/Ico';
import { derivedPriceLabel, servicePricingIssue } from '../../../lib/serviceForm';

/* Compact table view — the density option for large catalogs.

   Sorting is client-side on the already-loaded list (the admin catalog is
   small and fully in memory, which is also what makes filtering and
   multi-select instant). */

const COLUMNS = [
  { key: 'title', label: 'المنتج', sortable: true },
  { key: 'category', label: 'التصنيف', sortable: true },
  { key: 'price', label: 'السعر', sortable: true },
  { key: 'stock', label: 'المتبقي', sortable: false },
  { key: 'status', label: 'الحالة', sortable: false },
  { key: 'sortOrder', label: 'الترتيب', sortable: true },
  { key: 'actions', label: '', sortable: false },
];

export default function ServiceTable({
  services = [],
  selected,
  onToggleSelect,
  onToggleAll,
  onEdit,
  onToggleField,
  onDelete,
  sort = { key: '', dir: 'asc' },
  onSort,
}) {
  const allSelected = services.length > 0 && services.every((s) => selected.has(String(s._id)));

  return (
    <div className="table-wrap">
      <table className="table-admin">
        <thead>
          <tr>
            <th className="w-8">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => onToggleAll?.(e.target.checked)}
                className="h-4 w-4 accent-gold"
                aria-label="تحديد الكل"
              />
            </th>
            <th className="w-14" />
            {COLUMNS.map((col) => (
              <th key={col.key}>
                {col.sortable ? (
                  <button
                    type="button"
                    onClick={() => onSort?.(col.key)}
                    className="inline-flex items-center gap-1 transition hover:text-gold"
                  >
                    {col.label}
                    {sort.key === col.key && <Ico name={sort.dir === 'asc' ? 'up' : 'down'} />}
                  </button>
                ) : (
                  col.label
                )}
              </th>
            ))}
          </tr>
        </thead>

        <tbody>
          {services.map((service) => {
            const issue = servicePricingIssue(service);
            const id = String(service._id);
            return (
              <tr key={id} className={selected.has(id) ? 'bg-gold/[0.05]' : ''}>
                <td>
                  <input
                    type="checkbox"
                    checked={selected.has(id)}
                    onChange={(e) => onToggleSelect?.(service, e.nativeEvent)}
                    className="h-4 w-4 accent-gold"
                    aria-label={`تحديد ${service.title}`}
                  />
                </td>
                <td>
                  {service.image ? (
                    <img
                      src={service.image}
                      alt=""
                      loading="lazy"
                      className="h-9 w-12 rounded border border-white/5 object-cover"
                    />
                  ) : (
                    <span className="flex h-9 w-12 items-center justify-center rounded border border-white/5 bg-night text-gold/30">
                      <Ico name="placeholder" />
                    </span>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() => onEdit?.(service)}
                    className="text-start font-bold text-white transition hover:text-gold"
                  >
                    {service.title}
                  </button>
                  {issue && (
                    <span className="badge-warn ms-2" title={issue}>
                      <Ico name="warning" label={issue} />
                    </span>
                  )}
                </td>
                <td className="text-neutral-500">{service.category?.name || '—'}</td>
                <td dir="ltr" className="text-start">
                  {derivedPriceLabel(service)}
                </td>
                {/* Admin endpoint returns the raw counters; available to buy
                    is quantity minus what unpaid orders currently hold */}
                <td dir="ltr" className="text-start">
                  {service.stockEnabled ? (
                    (() => {
                      const remaining = Math.max(
                        0,
                        (service.stockQuantity || 0) - (service.stockReserved || 0)
                      );
                      return (
                        <span className={remaining === 0 ? 'font-bold text-red-400' : ''}>
                          {remaining}
                          {service.stockReserved > 0 && (
                            <span className="ms-1 text-[11px] text-neutral-500">
                              ({service.stockReserved} محجوز)
                            </span>
                          )}
                        </span>
                      );
                    })()
                  ) : (
                    <span className="text-neutral-600">∞</span>
                  )}
                </td>
                <td>
                  <span className="flex flex-wrap gap-1">
                    <AvailabilityBadge available={service.available} />
                    {service.featured && (
                      <span className="badge-gold">
                        <Ico name="featured" label="مميّز" />
                      </span>
                    )}
                    {service.discount?.enabled && (
                      <span className="badge-danger">
                        <Ico name="discount" label="عليه خصم" />
                      </span>
                    )}
                  </span>
                </td>
                <td dir="ltr" className="text-start text-neutral-500">
                  {service.sortOrder ?? 0}
                </td>
                <td>
                  <span className="flex flex-wrap justify-end gap-1.5">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => onToggleField?.(service, 'availability')}
                    >
                      {service.available ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => onToggleField?.(service, 'featured')}
                    >
                      {service.featured ? 'إلغاء التمييز' : 'تمييز'}
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => onEdit?.(service)}>
                      تعديل
                    </button>
                    <button type="button" className="btn-danger" onClick={() => onDelete?.(service)}>
                      حذف
                    </button>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
