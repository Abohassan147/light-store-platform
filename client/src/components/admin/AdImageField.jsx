import Ico from './Ico';
import { apiErrorMessage } from '../../api/axios';
import { useRef, useState } from 'react';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const MAX_BYTES = 5 * 1024 * 1024;
const RATIO_TOLERANCE = 0.02;

const formatSize = ({ width, height }) => `${width} × ${height} px`;

function readImageDimensions(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function ratioWarning(sizeSpec, imageInfo) {
  if (!sizeSpec?.ratio || !imageInfo?.width || !imageInfo?.height) return null;
  // contain slots (hero side columns) show the whole artwork over a blurred
  // fill — a ratio mismatch never crops anything, so nothing to warn about
  if (sizeSpec.objectFit === 'contain') return null;
  const imageRatio = imageInfo.width / imageInfo.height;
  const delta = Math.abs(imageRatio - sizeSpec.ratio) / sizeSpec.ratio;
  if (delta <= RATIO_TOLERANCE) return null;
  return {
    imageRatio,
    crop: imageRatio > sizeSpec.ratio ? 'sides' : 'vertical',
  };
}

/*
 * Homepage-ad image field (one per variant: desktop / mobile).
 *
 * Two modes, mirroring ImageUploadField:
 *  - Editing an existing ad (ad set): upload/delete hit the API immediately
 *    (POST/DELETE /admin/homepage-ads/<id>/image/<variant>).
 *  - Creating a new ad (ad null): the chosen file is held locally and
 *    reported via onPendingFile; the parent uploads it right after create.
 */
export default function AdImageField({
  ad,
  variant,
  label,
  hint,
  sizeSpec,
  api,
  onUploaded,
  onPendingFile,
}) {
  const inputRef = useRef(null);
  const [pendingPreview, setPendingPreview] = useState(null);
  const [imageInfo, setImageInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const currentUrl =
    pendingPreview || (variant === 'desktop' ? ad?.desktopImage : ad?.mobileImage) || '';
  const uploadPath = ad?._id ? `/admin/homepage-ads/${ad._id}/image/${variant}` : null;

  const validate = (file) => {
    if (!file) return 'اختر ملف صورة';
    if (!ACCEPT.split(',').includes(file.type)) return 'الصيغ المقبولة: JPG, PNG, WebP فقط';
    if (file.size > MAX_BYTES) return 'حجم الصورة أكبر من 5MB';
    return '';
  };

  const handlePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const problem = validate(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setImageInfo(await readImageDimensions(file));

    if (!uploadPath) {
      const reader = new FileReader();
      reader.onload = () => setPendingPreview(reader.result);
      reader.readAsDataURL(file);
      onPendingFile?.(file);
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const { data } = await api.post(uploadPath, fd);
      onUploaded?.(data);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر رفع الصورة'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!uploadPath) {
      setPendingPreview(null);
      setImageInfo(null);
      onPendingFile?.(null);
      return;
    }
    if (!window.confirm(`حذف صورة ${label}؟`)) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await api.delete(uploadPath);
      onUploaded?.(data);
      setImageInfo(null);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حذف الصورة'));
    } finally {
      setBusy(false);
    }
  };

  const warning = ratioWarning(sizeSpec, imageInfo);
  const previewStyle = sizeSpec?.aspectRatio
    ? { aspectRatio: sizeSpec.aspectRatio }
    : undefined;
  const previewWidth = sizeSpec?.ratio && sizeSpec.ratio < 0.8 ? 'w-24' : 'w-32';

  return (
    <div className="rounded-xl border border-white/10 bg-coal/60 p-3.5">
      <p className="mb-2 text-xs font-bold text-neutral-300">{label}</p>
      <div className="flex items-start gap-3">
        <div
          className={`relative ${previewWidth} ${
            sizeSpec?.aspectRatio ? '' : 'h-20'
          } shrink-0 overflow-hidden rounded-lg border border-white/10 bg-night`}
          style={previewStyle}
        >
          {currentUrl ? (
            <img
              src={currentUrl}
              alt=""
              className="h-full w-full object-cover"
              style={{ objectFit: sizeSpec?.objectFit || 'cover' }}
              onLoad={(e) => {
                setImageInfo({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                });
              }}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-neutral-600">
              <Ico name="placeholder" className="text-lg text-gold/40" />
              <span className="text-[10px]">بدون صورة</span>
            </div>
          )}
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-night/70">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-gold/20 border-t-gold" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="rounded-lg border border-gold/30 px-3 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10 disabled:opacity-40"
            >
              <><Ico name={currentUrl ? 'replace' : 'upload'} className="me-1 inline-block h-3.5 w-3.5 align-[-0.15em]" />{currentUrl ? 'استبدال' : 'رفع صورة'}</>
            </button>
            {currentUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-bold text-red-400 transition hover:bg-red-500/10 disabled:opacity-40"
              >
                حذف
              </button>
            )}
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={handlePick}
            />
          </div>
          {pendingPreview && !ad?._id && (
            <p className="flex items-center gap-1.5 text-[11px] text-gold-light"><Ico name="attach" className="h-3 w-3 shrink-0" />سترفع تلقائياً بعد الحفظ</p>
          )}
          <p className="text-[10px] text-neutral-500">
            {hint} · JPG / PNG / WebP بحد أقصى 5MB — الرفع إلى Amazon S3
            (homepage/banners/)
          </p>
          {warning && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-300">
              تنبيه: الصورة نسبتها{' '}
              <bdi dir="ltr">
                {imageInfo.width} × {imageInfo.height} px
              </bdi>{' '}
              بينما الحاوية المتوقعة <bdi dir="ltr">{formatSize(sizeSpec)}</bdi>.
              بسبب <bdi dir="ltr">object-fit: cover</bdi> سيتم قص{' '}
              {warning.crop === 'sides' ? 'الأطراف الجانبية' : 'الأعلى والأسفل'} وقد
              يختفي النص أو العناصر القريبة من الحواف.
            </p>
          )}
          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
