import Ico from '../../../components/admin/Ico';
import { money, count, percent } from './format';

/* Detailed money breakdown, each row compared against the previous period.

   The footnote is not decoration. The headline revenue figure CHANGED when
   the net-revenue rule was fixed: it now excludes fully refunded orders and
   subtracts partial refunds, matching the rule the loyalty tiers already
   used. On any store that has processed a refund the number visibly dropped,
   and an admin who sees that without explanation will report it as a bug. */

function delta(current, previous) {
  const cur = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function Delta({ current, previous, invert = false }) {
  const value = delta(current, previous);
  if (value === null) {
    return (
      <span className="text-neutral-700" title="لا توجد بيانات للفترة السابقة">
        —
      </span>
    );
  }
  const flat = Math.abs(value) < 0.05;
  // `invert` marks metrics where growth is bad (refunds, pending money)
  const good = invert ? value < 0 : value > 0;
  const tone = flat ? 'text-neutral-500' : good ? 'text-emerald-400' : 'text-red-400';
  return (
    <span className={`inline-flex items-center gap-1 font-bold ${tone}`}>
      {!flat && <Ico name={value > 0 ? 'up' : 'down'} className="h-3 w-3" />}
      <span dir="ltr">{Math.abs(value).toFixed(1)}%</span>
    </span>
  );
}

export default function FinancialSummary({ totals, previousTotals, currency = 'usd' }) {
  const t = totals || {};
  const p = previousTotals || {};
  const fm = (v) => money(v, currency);

  const rows = [
    { label: 'إجمالي المدفوع (قبل الاسترداد)', now: t.grossPaid, before: p.grossPaid, format: fm },
    { label: 'المبالغ المستردة', now: t.refunded, before: p.refunded, format: fm, invert: true },
    {
      label: 'صافي الإيرادات',
      now: t.netRevenue,
      before: p.netRevenue,
      format: fm,
      emphasis: true,
    },
    {
      label: 'بانتظار تأكيد الدفع',
      now: t.pendingAmount,
      before: null,
      format: fm,
      invert: true,
      hint: 'ليست إيرادات — تُحتسب فقط بعد تأكيد الدفع',
    },
    { label: 'خصومات الكوبونات', now: t.couponDiscount, before: p.couponDiscount, format: fm },
    { label: 'خصومات الخدمات', now: t.serviceDiscount, before: p.serviceDiscount, format: fm },
    { label: 'الخصومات اليدوية', now: t.manualDiscount, before: p.manualDiscount, format: fm },
    { label: 'الطلبات المدفوعة', now: t.paidOrders, before: p.paidOrders, format: count },
    { label: 'متوسط قيمة الطلب', now: t.aov, before: p.aov, format: fm },
    {
      label: 'نسبة التحويل إلى دفع',
      now: t.paidConversion,
      before: p.paidConversion,
      format: percent,
    },
  ];

  return (
    <div className="card">
      <h2 className="mb-4 font-extrabold text-white">الملخص المالي</h2>

      <div className="table-wrap">
        <table className="table-admin">
          <thead>
            <tr>
              <th>البند</th>
              <th className="text-end">الفترة الحالية</th>
              <th className="text-end">الفترة السابقة</th>
              <th className="text-end">التغيّر</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td className={row.emphasis ? 'font-bold text-white' : ''}>
                  {row.label}
                  {row.hint && <span className="field-hint block">{row.hint}</span>}
                </td>
                <td
                  className={`text-end ${row.emphasis ? 'text-lg font-black text-gold' : 'font-bold text-neutral-200'}`}
                  dir="ltr"
                >
                  {row.format(row.now)}
                </td>
                <td className="text-end text-neutral-500" dir="ltr">
                  {row.before === null ? '—' : row.format(row.before)}
                </td>
                <td className="text-end">
                  {row.before === null ? (
                    <span className="text-neutral-700">—</span>
                  ) : (
                    <Delta current={row.now} previous={row.before} invert={row.invert} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="field-hint mt-3">
        صافي الإيرادات يحتسب الطلبات المدفوعة والمؤكدة فقط: الطلب المسترد بالكامل يُستبعد نهائياً،
        والاسترداد الجزئي يُخصم من قيمة الطلب. هذه هي نفس القاعدة المستخدمة في احتساب مستويات
        العملاء — لذلك قد يظهر الرقم أقل مما كان معروضاً سابقاً.
      </p>
    </div>
  );
}
