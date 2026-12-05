import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import Service from '../models/Service.js';
import PortfolioItem from '../models/PortfolioItem.js';
import HomeGroup from '../models/HomeGroup.js';
import Category from '../models/Category.js';
import SiteSettings from '../models/SiteSettings.js';
import HomepageAd from '../models/HomepageAd.js';
import {
  isS3Configured,
  uploadImageToS3,
  deleteImageIfUnused,
  findOrphanImages,
  cleanupOrphanImages,
  readImageSize,
  ALLOWED_IMAGE_TYPES,
  GIF_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
} from '../lib/media.js';
import { logMediaEvent, logError } from '../lib/discordLog.js';

// Mounted inside routes/admin.js AFTER requireAdmin — every endpoint here is admin-only.
const router = Router();

// First of two layers. This one is a *claim* check: multer only ever sees
// `file.mimetype`, which is the Content-Type header the client put on its own
// multipart part and can set to anything. It is worth keeping because it
// rejects the obvious cases cheaply, before 5MB is buffered into memory — but
// it is not the security boundary. The real one is the magic-byte gate in
// uploadImageToS3 (see detectImageType in lib/media.js), which every route
// passes through and which refuses bytes that disagree with the declaration.
// jpeg/png/webp only — svg and anything executable are rejected by both.
// Size capped at 5MB by multer itself.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES[file.mimetype]) return cb(null, true);
    const err = new Error('نوع الملف غير مسموح — الصيغ المقبولة: JPG, PNG, WebP');
    err.code = 'BAD_IMAGE_TYPE';
    cb(err);
  },
});

// The animated store logo accepts GIF ONLY — MIME type AND file extension are
// both checked, so a PNG/JPG/WebP/SVG renamed or mislabeled as gif is rejected.
// Both are still client-supplied; the GIF87a/GIF89a byte check in
// uploadImageToS3 is what actually settles it. Exported for unit tests.
export function isGifUpload(file) {
  return (
    !!file &&
    GIF_IMAGE_TYPES[file.mimetype] !== undefined &&
    /\.gif$/i.test(String(file.originalname || ''))
  );
}

const uploadGif = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (isGifUpload(file)) return cb(null, true);
    const err = new Error('اللوجو المتحرك يقبل ملف GIF فقط');
    err.code = 'BAD_IMAGE_TYPE';
    cb(err);
  },
});

// Multer errors become clean 400s instead of falling through to the 500 handler
function multerErrorsTo400(middleware) {
  return (req, res, next) =>
    middleware(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        logMediaEvent({
          event: 'رُفض ملف مرفوع — الحجم أكبر من المسموح (5MB)',
          ok: false,
          entity: req.originalUrl,
        }).catch(() => {});
        return res.status(400).json({ message: 'حجم الصورة أكبر من 5MB' });
      }
      if (err.code === 'BAD_IMAGE_TYPE') {
        logMediaEvent({
          event: 'رُفض ملف مرفوع — نوع الملف غير مسموح',
          ok: false,
          entity: req.originalUrl,
        }).catch(() => {});
        return res.status(400).json({ message: err.message });
      }
      next(err);
    });
}

const uploadSingle = (field) => multerErrorsTo400(upload.single(field));
const uploadSingleGif = (field) => multerErrorsTo400(uploadGif.single(field));

function requireS3(req, res, next) {
  if (!isS3Configured()) {
    return res.status(503).json({
      message:
        'رفع الصور غير مفعّل — أضف AWS_REGION و AWS_ACCESS_KEY_ID و AWS_SECRET_ACCESS_KEY و AWS_S3_BUCKET في ملف .env للسيرفر ثم أعد تشغيله',
    });
  }
  next();
}

function validId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'معرّف غير صالح' });
  }
  next();
}

// Shared upload/replace flow: upload new image FIRST, then update the DB,
// and only after a successful save delete the old key (if nothing else uses it).
async function attachImage({ doc, file, prefix, entityKey, excludes, entityLabel }) {
  const oldKey = doc.imageKey;
  const { key, url } = await uploadImageToS3({
    buffer: file.buffer,
    mimeType: file.mimetype,
    prefix,
    entityKey,
  });
  doc.image = url;
  doc.imageKey = key;
  // Banner documents reserve the artwork's exact space before it loads
  if ('imageWidth' in doc) {
    const size = readImageSize(file.buffer, file.mimetype);
    doc.imageWidth = size?.width || 0;
    doc.imageHeight = size?.height || 0;
  }
  await doc.save();
  if (oldKey && oldKey !== key) await deleteImageIfUnused(oldKey, excludes);
  logMediaEvent({
    event: oldKey ? 'استُبدلت صورة' : 'رُفعت صورة جديدة',
    ok: true,
    entity: entityLabel,
    objectKey: key,
    detail: oldKey ? `المفتاح السابق: ${oldKey}` : undefined,
  }).catch(() => {});
}

async function detachImage({ doc, excludes, entityLabel }) {
  const oldKey = doc.imageKey;
  doc.image = '';
  doc.imageKey = '';
  doc.imageAlt = '';
  if ('imageWidth' in doc) {
    doc.imageWidth = 0;
    doc.imageHeight = 0;
  }
  await doc.save();
  if (oldKey) await deleteImageIfUnused(oldKey, excludes);
  logMediaEvent({
    event: 'حُذفت صورة',
    ok: true,
    entity: entityLabel,
    objectKey: oldKey || undefined,
  }).catch(() => {});
}

// ---------- Service image ----------

// POST /api/admin/services/:id/image — upload or replace
router.post('/services/:id/image', validId, requireS3, uploadSingle('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
    const service = await Service.findById(req.params.id);
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    await attachImage({
      doc: service,
      file: req.file,
      prefix: 'services/',
      entityKey: service.slug || service._id,
      excludes: { excludeService: service._id },
      entityLabel: `خدمة: ${service.title}`,
    });
    if (req.body.imageAlt !== undefined) {
      service.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
      await service.save();
    }
    res.json(await service.populate('category', 'name slug'));
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/services/:id/image
router.delete('/services/:id/image', validId, async (req, res, next) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });
    await detachImage({
      doc: service,
      excludes: { excludeService: service._id },
      entityLabel: `خدمة: ${service.title}`,
    });
    res.json(await service.populate('category', 'name slug'));
  } catch (err) {
    next(err);
  }
});

// ---------- Portfolio image ----------

// POST /api/admin/portfolio/:id/image — upload or replace
router.post('/portfolio/:id/image', validId, requireS3, uploadSingle('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
    const item = await PortfolioItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    await attachImage({
      doc: item,
      file: req.file,
      prefix: 'portfolio/',
      entityKey: item._id,
      excludes: { excludePortfolio: item._id },
      entityLabel: `عمل معرض: ${item.title}`,
    });
    if (req.body.imageAlt !== undefined) {
      item.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
      await item.save();
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/portfolio/:id/image
router.delete('/portfolio/:id/image', validId, async (req, res, next) => {
  try {
    const item = await PortfolioItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    await detachImage({
      doc: item,
      excludes: { excludePortfolio: item._id },
      entityLabel: `عمل معرض: ${item.title}`,
    });
    res.json(item);
  } catch (err) {
    next(err);
  }
});

// ---------- Portfolio gallery (multiple images per project) ----------

const MAX_GALLERY_IMAGES = 12;

// POST /api/admin/portfolio/:id/gallery — append one gallery image
router.post('/portfolio/:id/gallery', validId, requireS3, uploadSingle('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
    const item = await PortfolioItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    if ((item.gallery || []).length >= MAX_GALLERY_IMAGES) {
      return res
        .status(400)
        .json({ message: `الحد الأقصى لصور المعرض هو ${MAX_GALLERY_IMAGES} صورة` });
    }
    const { key, url } = await uploadImageToS3({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      prefix: 'portfolio/',
      entityKey: `${item._id}-g`,
    });
    item.gallery.push({
      url,
      key,
      alt: String(req.body.alt || '').trim().slice(0, 200),
    });
    await item.save();
    logMediaEvent({
      event: 'أُضيفت صورة إلى معرض مشروع',
      ok: true,
      entity: `عمل معرض: ${item.title}`,
    }).catch(() => {});
    res.json(item);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/portfolio/:id/gallery/:index — remove one gallery image
// (by position; S3 object deleted only when nothing else references it)
router.delete('/portfolio/:id/gallery/:index', validId, async (req, res, next) => {
  try {
    const item = await PortfolioItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'العمل غير موجود' });
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= (item.gallery || []).length) {
      return res.status(404).json({ message: 'الصورة غير موجودة في معرض هذا المشروع' });
    }
    const [removed] = item.gallery.splice(index, 1);
    await item.save();
    if (removed?.key) {
      await deleteImageIfUnused(removed.key, { excludePortfolio: item._id });
    }
    res.json(item);
  } catch (err) {
    next(err);
  }
});

// ---------- Category banner image ----------

// POST /api/admin/categories/:id/image — upload or replace
router.post('/categories/:id/image', validId, requireS3, uploadSingle('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ message: 'التصنيف غير موجود' });
    await attachImage({
      doc: category,
      file: req.file,
      // The S3 bucket policy grants public read to specific prefixes only
      // (services/, portfolio/, settings/, homepage/banners/). Banner artwork
      // therefore lives under homepage/banners/ — a new prefix would upload
      // fine but return 403 to visitors. entityKey keeps it in its own folder.
      prefix: 'homepage/banners/',
      entityKey: `category-${category.slug || category._id}`,
      excludes: { excludeCategory: category._id },
      entityLabel: `تصنيف: ${category.name}`,
    });
    if (req.body.imageAlt !== undefined) {
      category.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
      await category.save();
    }
    res.json(category);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/categories/:id/image
router.delete('/categories/:id/image', validId, async (req, res, next) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ message: 'التصنيف غير موجود' });
    await detachImage({
      doc: category,
      excludes: { excludeCategory: category._id },
      entityLabel: `تصنيف: ${category.name}`,
    });
    res.json(category);
  } catch (err) {
    next(err);
  }
});

// ---------- Homepage group-section banner image ----------

// POST /api/admin/home-groups/:id/image — upload or replace
router.post('/home-groups/:id/image', validId, requireS3, uploadSingle('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
    const group = await HomeGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ message: 'القسم غير موجود' });
    await attachImage({
      doc: group,
      file: req.file,
      // Public-readable prefix — see the note on the category banner route
      prefix: 'homepage/banners/',
      entityKey: `group-${group._id}`,
      excludes: { excludeHomeGroup: group._id },
      entityLabel: `بانر قسم: ${group.name}`,
    });
    if (req.body.imageAlt !== undefined) {
      group.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
      await group.save();
    }
    res.json(group);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/home-groups/:id/image
router.delete('/home-groups/:id/image', validId, async (req, res, next) => {
  try {
    const group = await HomeGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ message: 'القسم غير موجود' });
    await detachImage({
      doc: group,
      excludes: { excludeHomeGroup: group._id },
      entityLabel: `بانر قسم: ${group.name}`,
    });
    res.json(group);
  } catch (err) {
    next(err);
  }
});

// ---------- Homepage ad images (desktop / mobile variants) ----------

// Each ad has two independent images. The variant URL segment picks which
// pair of fields is written; anything else is a 404 before touching S3.
const AD_IMAGE_FIELDS = {
  desktop: { url: 'desktopImage', key: 'desktopImageKey' },
  mobile: { url: 'mobileImage', key: 'mobileImageKey' },
};

function adVariant(req, res, next) {
  if (!AD_IMAGE_FIELDS[req.params.variant]) {
    return res.status(404).json({ message: 'نوع الصورة غير معروف — desktop أو mobile فقط' });
  }
  next();
}

// POST /api/admin/homepage-ads/:id/image/:variant — upload or replace.
// Same upload-first discipline as attachImage: S3 accepts the new file before
// the DB is updated, and the old object is deleted only after the save
// succeeded (and only if nothing else references it).
router.post(
  '/homepage-ads/:id/image/:variant',
  validId,
  adVariant,
  requireS3,
  uploadSingle('image'),
  async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
      const ad = await HomepageAd.findById(req.params.id);
      if (!ad) return res.status(404).json({ message: 'الإعلان غير موجود' });
      const fields = AD_IMAGE_FIELDS[req.params.variant];
      const oldKey = ad[fields.key];
      const { key, url } = await uploadImageToS3({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        prefix: 'homepage/banners/',
        entityKey: `${ad._id}-${req.params.variant}`,
      });
      ad[fields.url] = url;
      ad[fields.key] = key;
      if (req.body.imageAlt !== undefined) {
        ad.imageAlt = String(req.body.imageAlt).trim().slice(0, 200);
      }
      await ad.save();
      if (oldKey && oldKey !== key) await deleteImageIfUnused(oldKey, { excludeAd: ad._id });
      res.json(ad);
      logMediaEvent({
        event: oldKey ? 'استُبدلت صورة إعلان' : 'رُفعت صورة إعلان',
        ok: true,
        entity: `إعلان: ${ad.title} (${req.params.variant})`,
        objectKey: key,
      }).catch(() => {});
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/homepage-ads/:id/image/:variant
router.delete('/homepage-ads/:id/image/:variant', validId, adVariant, async (req, res, next) => {
  try {
    const ad = await HomepageAd.findById(req.params.id);
    if (!ad) return res.status(404).json({ message: 'الإعلان غير موجود' });
    const fields = AD_IMAGE_FIELDS[req.params.variant];
    const oldKey = ad[fields.key];
    ad[fields.url] = '';
    ad[fields.key] = '';
    await ad.save();
    if (oldKey) await deleteImageIfUnused(oldKey, { excludeAd: ad._id });
    res.json(ad);
    logMediaEvent({
      event: 'حُذفت صورة إعلان',
      ok: true,
      entity: `إعلان: ${ad.title} (${req.params.variant})`,
      objectKey: oldKey || undefined,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// ---------- Animated store logo (site settings) ----------

// POST /api/admin/settings/logo — upload or replace the navbar GIF logo.
// Same upload-first discipline as attachImage: the settings document is only
// updated after S3 accepted the new file, and the old object is deleted only
// after the save succeeded (and only via its trusted stored key).
router.post('/settings/logo', requireS3, uploadSingleGif('logo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'اختر ملف GIF أولاً' });
    const settings = await SiteSettings.getSingleton();
    const oldKey = settings.logoGifKey;
    const { key, url } = await uploadImageToS3({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      prefix: 'settings/',
      entityKey: 'logo',
      allowedTypes: GIF_IMAGE_TYPES,
    });
    settings.logoGifUrl = url;
    settings.logoGifKey = key;
    await settings.save();
    if (oldKey && oldKey !== key) await deleteImageIfUnused(oldKey);
    res.json({ logoGifUrl: settings.logoGifUrl });
    logMediaEvent({
      event: oldKey ? 'استُبدل شعار الموقع (GIF)' : 'رُفع شعار الموقع (GIF)',
      ok: true,
      entity: 'إعدادات الموقع — اللوجو المتحرك',
      objectKey: key,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/settings/logo — back to the default CSS logo
router.delete('/settings/logo', async (req, res, next) => {
  try {
    const settings = await SiteSettings.getSingleton();
    const oldKey = settings.logoGifKey;
    settings.logoGifUrl = '';
    settings.logoGifKey = '';
    await settings.save();
    if (oldKey) await deleteImageIfUnused(oldKey);
    res.json({ logoGifUrl: '' });
    logMediaEvent({
      event: 'حُذف شعار الموقع (GIF) — عاد اللوجو الافتراضي',
      ok: true,
      entity: 'إعدادات الموقع — اللوجو المتحرك',
      objectKey: oldKey || undefined,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// ---------- Site-wide background image (site settings) ----------

// POST /api/admin/settings/background — upload or replace the storefront
// background image (JPG/PNG/WebP). Same upload-first discipline as the logo:
// the settings document is only updated after S3 accepted the new file, and
// the old object is deleted only after the save succeeded.
router.post(
  '/settings/background',
  requireS3,
  uploadSingle('background'),
  async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ message: 'اختر ملف صورة أولاً' });
      const settings = await SiteSettings.getSingleton();
      const oldKey = settings.backgroundImageKey;
      const { key, url } = await uploadImageToS3({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        prefix: 'settings/',
        entityKey: 'background',
      });
      settings.backgroundImageUrl = url;
      settings.backgroundImageKey = key;
      await settings.save();
      if (oldKey && oldKey !== key) await deleteImageIfUnused(oldKey);
      res.json({
        backgroundImageUrl: settings.backgroundImageUrl,
        backgroundIntensity: settings.backgroundIntensity,
      });
      logMediaEvent({
        event: oldKey ? 'استُبدلت خلفية الموقع' : 'رُفعت خلفية الموقع',
        ok: true,
        entity: 'إعدادات الموقع — خلفية الموقع',
        objectKey: key,
      }).catch(() => {});
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/admin/settings/background — back to the plain black theme
router.delete('/settings/background', async (req, res, next) => {
  try {
    const settings = await SiteSettings.getSingleton();
    const oldKey = settings.backgroundImageKey;
    settings.backgroundImageUrl = '';
    settings.backgroundImageKey = '';
    await settings.save();
    if (oldKey) await deleteImageIfUnused(oldKey);
    res.json({ backgroundImageUrl: '' });
    logMediaEvent({
      event: 'حُذفت خلفية الموقع — عادت الخلفية السوداء الافتراضية',
      ok: true,
      entity: 'إعدادات الموقع — خلفية الموقع',
      objectKey: oldKey || undefined,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// ---------- Media maintenance ----------

// GET /api/admin/media/orphans — dry run only, never deletes anything
router.get('/media/orphans', requireS3, async (req, res, next) => {
  try {
    res.json(await findOrphanImages());
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/media/cleanup — deletes orphans under services/ and portfolio/
// only, and only with an explicit confirm flag from the admin UI dialog
router.post('/media/cleanup', requireS3, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ message: 'التنظيف يتطلب تأكيداً صريحاً' });
    }
    const report = await cleanupOrphanImages();
    res.json(report);
    logMediaEvent({
      event: 'تنظيف صور غير مستخدمة من S3',
      ok: true,
      entity: 'صيانة الوسائط',
      detail: `حُذف ${report.deleted} من أصل ${report.requested} ملفاً يتيماً (${report.freedBytes} bytes)`,
    }).catch(() => {});
  } catch (err) {
    next(err);
  }
});

// uploadImageToS3 re-checks the declared type AND the real file bytes, and
// throws rather than uploading. Those throws land here, not in the multer
// fileFilter path above, so they need the same clean 400 treatment — otherwise
// an admin who picked a corrupt or mislabeled file gets an opaque 500 and the
// error is filed as a server fault. Both codes are raised before any S3 call.
router.use((err, req, res, next) => {
  if (err?.code === 'BAD_IMAGE_TYPE' || err?.code === 'IMAGE_TOO_LARGE') {
    const tooLarge = err.code === 'IMAGE_TOO_LARGE';
    logMediaEvent({
      event: tooLarge
        ? 'رُفض ملف مرفوع — الحجم أكبر من المسموح (5MB)'
        : 'رُفض ملف مرفوع — محتوى الملف لا يطابق النوع المُعلن',
      ok: false,
      entity: req.originalUrl,
    }).catch(() => {});
    return res.status(400).json({
      message: tooLarge
        ? 'حجم الصورة أكبر من 5MB'
        : 'محتوى الملف لا يطابق نوعه — الصيغ المقبولة: JPG, PNG, WebP',
    });
  }
  next(err);
});

// AWS SDK failures (bad credentials, wrong region/bucket, network) become a
// clear 502 for the admin UI instead of a generic 500
router.use((err, req, res, next) => {
  if (err?.$metadata || /S3|Bucket|Credentials/i.test(err?.name || '')) {
    console.error('S3 error:', err.name, '-', err.message);
    // Event → media log, technical detail → errors log. Never any AWS keys.
    logMediaEvent({
      event: `فشل عملية S3 (${err.name || 'S3 error'})`,
      ok: false,
      entity: req.originalUrl,
      detail: 'راجع سجل الأخطاء للتفاصيل التقنية',
    }).catch(() => {});
    logError({
      module: 'routes/adminMedia.js',
      operation: `S3 — ${req.method} ${req.originalUrl}`,
      err,
    }).catch(() => {});
    return res.status(502).json({
      message: 'تعذر الوصول إلى Amazon S3 — تحقق من المفاتيح والمنطقة واسم الـ bucket في .env',
    });
  }
  next(err);
});

export default router;
