import { useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function MediaManage() {
  const [report, setReport] = useState(null); // dry-run result
  const [scanning, setScanning] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null); // cleanup result
  const [error, setError] = useState('');

  const scan = async () => {
    setScanning(true);
    setError('');
    setResult(null);
    setConfirming(false);
    try {
      const { data } = await api.get('/admin/media/orphans');
      setReport(data);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر فحص الصور'));
      setReport(null);
    } finally {
      setScanning(false);
    }
  };

  const cleanup = async () => {
    setCleaning(true);
    setError('');
    try {
      const { data } = await api.post('/admin/media/cleanup', { confirm: true });
      setResult(data);
      setConfirming(false);
      // Re-scan so the list reflects reality after the delete
      const { data: fresh } = await api.get('/admin/media/orphans');
      setReport(fresh);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ التنظيف'));
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-black text-white">إدارة الوسائط</h1>
        <p className="mt-1 text-xs text-neutral-500">
          فحص وتنظيف صور Amazon S3 غير المستخدمة — يشمل مساري services/ و portfolio/ فقط
        </p>
      </div>

      {/* How it works */}
      <div className="card mb-6 !border-gold/15 text-sm leading-relaxed text-neutral-400">
        <h2 className="mb-2 font-extrabold text-white">كيف يعمل التنظيف؟</h2>
        <ul className="list-inside list-disc space-y-1">
          <li>الفحص يقارن كل ملف في S3 تحت <code className="text-gold" dir="ltr">services/</code> و <code className="text-gold" dir="ltr">portfolio/</code> مع الصور المستخدمة فعلياً في الخدمات والأعمال.</li>
          <li>أي ملف غير مرتبط بأي خدمة أو عمل يعتبر «صورة يتيمة» قابلة للحذف.</li>
          <li>الفحص لا يحذف شيئاً — الحذف يتم فقط بعد تأكيدك الصريح.</li>
          <li>الملفات خارج هذين المسارين (شعارات، إعدادات، أي شيء آخر) لا تُمس أبداً.</li>
        </ul>
      </div>

      <div className="mb-6 flex flex-wrap gap-3">
        <button type="button" onClick={scan} disabled={scanning || cleaning} className="btn-gold px-6 py-2.5 text-sm">
          {scanning ? 'جارٍ الفحص...' : '🔍 فحص الصور غير المستخدمة'}
        </button>
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400">
          {error}
        </p>
      )}

      {result && (
        <p className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-400">
          ✔ اكتمل التنظيف: حُذف {result.deleted} من {result.requested} ملف — تحرر{' '}
          {formatBytes(result.freedBytes)}
        </p>
      )}

      {report && (
        <>
          {/* Summary */}
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card !p-4 text-center">
              <p className="text-2xl font-black text-white">{report.totalObjects}</p>
              <p className="mt-1 text-xs text-neutral-500">ملف في S3 (المسارات المُدارة)</p>
            </div>
            <div className="card !p-4 text-center">
              <p className="text-2xl font-black text-emerald-400">{report.usedKeys}</p>
              <p className="mt-1 text-xs text-neutral-500">صورة مستخدمة</p>
            </div>
            <div className="card !p-4 text-center">
              <p className={`text-2xl font-black ${report.orphanCount ? 'text-amber-400' : 'text-white'}`}>
                {report.orphanCount}
              </p>
              <p className="mt-1 text-xs text-neutral-500">صورة يتيمة</p>
            </div>
            <div className="card !p-4 text-center">
              <p className="text-2xl font-black text-gold">{formatBytes(report.orphanBytes)}</p>
              <p className="mt-1 text-xs text-neutral-500">حجم قابل للتحرير</p>
            </div>
          </div>

          {report.orphanCount === 0 ? (
            <div className="card py-10 text-center">
              <p className="text-3xl">✨</p>
              <p className="mt-2 font-extrabold text-white">لا توجد صور يتيمة</p>
              <p className="mt-1 text-sm text-neutral-500">كل الصور في S3 مستخدمة فعلياً — لا شيء يحتاج تنظيفاً</p>
            </div>
          ) : (
            <>
              {/* Orphan list */}
              <div className="card mb-5 overflow-x-auto !p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-start text-xs text-neutral-500">
                      <th className="px-4 py-3 text-start font-bold">imageKey</th>
                      <th className="px-4 py-3 text-start font-bold">الحجم</th>
                      <th className="px-4 py-3 text-start font-bold">آخر تعديل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.orphans.map((o) => (
                      <tr key={o.key} className="border-b border-white/5 last:border-0">
                        <td className="px-4 py-2.5">
                          <code className="text-xs text-neutral-300" dir="ltr">{o.key}</code>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-neutral-400">{formatBytes(o.size)}</td>
                        <td className="px-4 py-2.5 text-xs text-neutral-500">
                          {o.lastModified ? new Date(o.lastModified).toLocaleDateString('ar-EG') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Cleanup with explicit two-step confirmation */}
              {!confirming ? (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  disabled={cleaning}
                  className="rounded-xl border border-red-500/30 px-6 py-2.5 text-sm font-bold text-red-400 transition hover:bg-red-500/10"
                >
                  🗑 حذف الصور اليتيمة ({report.orphanCount})
                </button>
              ) : (
                <div className="card !border-red-500/30 bg-red-500/5">
                  <p className="mb-1 font-extrabold text-red-400">⚠ تأكيد الحذف النهائي</p>
                  <p className="mb-4 text-sm leading-relaxed text-neutral-300">
                    سيحذف <span className="font-bold text-red-400">{report.orphanCount}</span> ملفاً من S3
                    نهائياً ({formatBytes(report.orphanBytes)}) — هذه الملفات غير مرتبطة بأي خدمة أو عمل،
                    ولا يمكن التراجع عن الحذف.
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={cleanup}
                      disabled={cleaning}
                      className="rounded-xl bg-red-500 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-red-600 disabled:opacity-40"
                    >
                      {cleaning ? 'جارٍ الحذف...' : 'نعم، احذف نهائياً'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      disabled={cleaning}
                      className="btn-outline px-6 py-2.5 text-sm"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {!report && !scanning && !error && (
        <div className="card py-10 text-center text-sm text-neutral-500">
          اضغط «فحص الصور غير المستخدمة» لبدء فحص آمن (لا يحذف شيئاً)
        </div>
      )}
    </div>
  );
}
