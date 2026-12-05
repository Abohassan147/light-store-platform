import { useRef, useState } from 'react';
import Ico from './Ico';
import { apiErrorMessage } from '../../api/axios';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const MAX_BYTES = 5 * 1024 * 1024;

/*
 * Admin image field used by the Services and Portfolio forms.
 *
 * Two modes:
 *  - Editing an existing record (entity set): "رفع" uploads immediately to
 *    POST {uploadPath} and "حذف الصورة" calls DELETE {uploadPath}.
 *  - Creating a new record (entity null): the chosen file is held locally and
 *    reported via onPendingFile — the parent uploads it right after create.
 */
export default function ImageUploadField({
  entity, // current record or null (create mode)
  uploadPath, // e.g. `/admin/services/<id>/image`
  api,
  imageAlt,
  onAltChange,
  onUploaded, // (updatedEntity) => void
  onPendingFile, // (file|null) => void — create mode only
}) {
  const inputRef = useRef(null);
  const [pendingPreview, setPendingPreview] = useState(null);
  const [pendingName, setPendingName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const currentUrl = pendingPreview || entity?.image || '';
  const hasUploadedImage = Boolean(entity?.imageKey);
  // Records created before the S3 system may hold an external URL — shown but
  // not offered as an input; uploading replaces it with a managed S3 image
  const isLegacyExternal = Boolean(entity?.image && !entity?.imageKey);

  const validate = (file) => {
    if (!file) return 'اختر ملف صورة';
    if (!ACCEPT.split(',').includes(file.type)) return 'الصيغ المقبولة: JPG, PNG, WebP فقط';
    if (file.size > MAX_BYTES) return 'حجم الصورة أكبر من 5MB';
    return '';
  };

  const handlePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    const problem = validate(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');

    if (!entity?._id) {
      // Create mode: hold the file, parent uploads after the record is created
      setPendingName(file.name);
      const reader = new FileReader();
      reader.onload = () => setPendingPreview(reader.result);
      reader.readAsDataURL(file);
      onPendingFile?.(file);
      return;
    }

    // Edit mode: upload now
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      if (imageAlt) fd.append('imageAlt', imageAlt);
      const { data } = await api.post(uploadPath, fd);
      onUploaded?.(data);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر رفع الصورة'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!entity?._id) {
      setPendingPreview(null);
      setPendingName('');
      onPendingFile?.(null);
      return;
    }
    if (!window.confirm('حذف صورة هذا العنصر نهائياً؟ سيظهر بالشكل الافتراضي في الموقع.')) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await api.delete(uploadPath);
      onUploaded?.(data);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حذف الصورة'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-coal/60 p-4">
      <div className="flex flex-wrap items-start gap-4">
        {/* Preview */}
        <div className="relative h-24 w-36 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-night">
          {currentUrl ? (
            <img src={currentUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-neutral-600">
              <Ico name="placeholder" className="text-xl text-gold/40" />
              <span className="text-[10px]">بدون صورة</span>
            </div>
          )}
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-night/70">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-gold/20 border-t-gold" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gold/30 px-4 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10 disabled:opacity-40"
            >
              <Ico name={currentUrl ? 'replace' : 'upload'} className="h-3.5 w-3.5" />
              {currentUrl ? 'استبدال الصورة' : 'رفع صورة'}
            </button>
            {(currentUrl || hasUploadedImage) && (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="rounded-lg border border-red-500/30 px-4 py-1.5 text-xs font-bold text-red-400 transition hover:bg-red-500/10 disabled:opacity-40"
              >
                حذف الصورة
              </button>
            )}
            <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={handlePick} />
          </div>

          {pendingName && !entity?._id && (
            <p className="flex items-center gap-1.5 text-xs text-gold-light">
              <Ico name="attach" className="h-3.5 w-3.5 shrink-0" />
              {pendingName} — سترفع تلقائياً بعد الحفظ
            </p>
          )}

          <input
            className="input !py-2 text-sm"
            placeholder="النص البديل للصورة (Alt) — يفيد الوصول وSEO"
            value={imageAlt}
            onChange={(e) => onAltChange?.(e.target.value)}
          />

          {isLegacyExternal && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-400">
              <Ico name="warning" className="me-1 inline-block h-3.5 w-3.5 align-[-0.15em]" />
              هذه صورة برابط خارجي قديم — لا يشملها تنظيف الوسائط. ارفع صورة من جهازك
              لتصبح مُدارة على S3.
            </p>
          )}

          <p className="text-[11px] text-neutral-500">
            JPG / PNG / WebP — بحد أقصى 5MB. الرفع يتم إلى Amazon S3
            {hasUploadedImage && ' · الصورة الحالية مرفوعة على S3'}
          </p>
          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
