import { Router } from 'express';
import mongoose from 'mongoose';
import HomepageAd, {
  AD_PLACEMENTS,
  AD_BACKGROUNDS,
  AD_CONTENT_MODES,
  sanitizeAdLink,
} from '../models/HomepageAd.js';
import { deleteImageIfUnused } from '../lib/media.js';
import { auditAdmin } from '../lib/adminAudit.js';

// Mounted inside routes/admin.js AFTER requireAdmin — every endpoint here is admin-only.
const router = Router();

// null for empty/invalid input so a bad date can never become "Invalid Date"
function parseDateOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// undefined = field absent from the request (keep the stored value).
// Image URLs/keys are intentionally NOT accepted here — they are set only by
// the upload endpoints (routes/adminMedia.js) so cleanup can trust the keys
// and no external image URL can ever be injected.
function adBody(body) {
  const b = body || {};
  return {
    title: b.title === undefined ? undefined : String(b.title).trim().slice(0, 200),
    subtitle: b.subtitle === undefined ? undefined : String(b.subtitle).trim().slice(0, 500),
    badge: b.badge === undefined ? undefined : String(b.badge).trim().slice(0, 60),
    buttonText: b.buttonText === undefined ? undefined : String(b.buttonText).trim().slice(0, 60),
    buttonLink: b.buttonLink === undefined ? undefined : sanitizeAdLink(b.buttonLink),
    placement: AD_PLACEMENTS.includes(b.placement) ? b.placement : undefined,
    sortOrder: b.sortOrder === undefined ? undefined : Number(b.sortOrder) || 0,
    isActive: b.isActive === undefined ? undefined : !!b.isActive,
    startAt: b.startAt === undefined ? undefined : parseDateOrNull(b.startAt),
    endAt: b.endAt === undefined ? undefined : parseDateOrNull(b.endAt),
    imageAlt: b.imageAlt === undefined ? undefined : String(b.imageAlt).trim().slice(0, 200),
    background: AD_BACKGROUNDS.includes(b.background) ? b.background : undefined,
    // Only explicit valid modes are stored; unknown values keep the old value
    contentMode: AD_CONTENT_MODES.includes(b.contentMode) ? b.contentMode : undefined,
  };
}

// Arabic validation message, or null when the ad config is coherent
function validateAd(data) {
  if (!data.title) return 'عنوان الإعلان مطلوب';
  if (data.buttonLink === null) {
    return 'رابط الزر غير صالح — يُقبل مسار داخلي يبدأ بـ / أو رابط https فقط';
  }
  if (data.startAt && data.endAt && data.endAt <= data.startAt) {
    return 'تاريخ نهاية العرض يجب أن يكون بعد تاريخ بدايته';
  }
  return null;
}

function validId(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: 'معرّف الإعلان غير صالح' });
  }
  next();
}

// GET /api/admin/homepage-ads — everything, including inactive/scheduled
router.get('/homepage-ads', async (req, res, next) => {
  try {
    const ads = await HomepageAd.find().sort({ placement: 1, sortOrder: 1, createdAt: -1 });
    res.json(ads);
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/homepage-ads
router.post('/homepage-ads', async (req, res, next) => {
  try {
    const data = adBody(req.body);
    if (data.placement === undefined) data.placement = 'hero_main';
    const invalid = validateAd({ ...data, title: data.title || '' });
    if (invalid) return res.status(400).json({ message: invalid });
    const ad = await HomepageAd.create(data);
    res.status(201).json(ad);
    auditAdmin(req, {
      action: 'إنشاء إعلان صفحة رئيسية',
      entity: 'homepageAd',
      entityLabel: ad.title,
      entityId: ad._id,
      after: ad,
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/homepage-ads/:id
router.put('/homepage-ads/:id', validId, async (req, res, next) => {
  try {
    const data = adBody(req.body);
    const existing = await HomepageAd.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'الإعلان غير موجود' });
    const invalid = validateAd({
      title: data.title === undefined ? existing.title : data.title,
      buttonLink: data.buttonLink === undefined ? existing.buttonLink : data.buttonLink,
      startAt: data.startAt === undefined ? existing.startAt : data.startAt,
      endAt: data.endAt === undefined ? existing.endAt : data.endAt,
    });
    if (invalid) return res.status(400).json({ message: invalid });
    const ad = await HomepageAd.findByIdAndUpdate(req.params.id, data, {
      new: true,
      runValidators: true,
    });
    res.json(ad);
    auditAdmin(req, {
      action: 'تعديل إعلان صفحة رئيسية',
      entity: 'homepageAd',
      entityLabel: ad.title,
      entityId: ad._id,
      before: existing,
      after: ad,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/homepage-ads/:id/active — quick enable/disable toggle
router.patch('/homepage-ads/:id/active', validId, async (req, res, next) => {
  try {
    const ad = await HomepageAd.findById(req.params.id);
    if (!ad) return res.status(404).json({ message: 'الإعلان غير موجود' });
    const wasActive = ad.isActive;
    ad.isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : !ad.isActive;
    await ad.save();
    res.json(ad);
    auditAdmin(req, {
      action: ad.isActive ? 'تفعيل إعلان' : 'تعطيل إعلان',
      entity: 'homepageAd',
      entityLabel: ad.title,
      entityId: ad._id,
      before: { isActive: wasActive },
      after: { isActive: ad.isActive },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/homepage-ads/reorder — { ids: [...] } in the desired order;
// each listed ad gets sortOrder = its index. Unknown ids are ignored.
router.patch('/homepage-ads/reorder', async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter((id) => mongoose.isValidObjectId(id))
      : [];
    if (!ids.length) return res.status(400).json({ message: 'قائمة الترتيب فارغة' });
    await Promise.all(
      ids.map((id, index) => HomepageAd.updateOne({ _id: id }, { sortOrder: index }))
    );
    const ads = await HomepageAd.find().sort({ placement: 1, sortOrder: 1, createdAt: -1 });
    res.json(ads);
    auditAdmin(req, {
      action: 'إعادة ترتيب إعلانات الصفحة الرئيسية',
      entity: 'homepageAd',
      entityLabel: `${ids.length} إعلان`,
      note: 'أُعيد ترتيب الإعلانات حسب القائمة المرسلة من لوحة الإدارة',
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/homepage-ads/:id — the images are removed from S3 only
// when no other document still references the same keys
router.delete('/homepage-ads/:id', validId, async (req, res, next) => {
  try {
    const ad = await HomepageAd.findByIdAndDelete(req.params.id);
    if (!ad) return res.status(404).json({ message: 'الإعلان غير موجود' });
    // The document is gone, so its own references no longer count
    if (ad.desktopImageKey) await deleteImageIfUnused(ad.desktopImageKey);
    if (ad.mobileImageKey && ad.mobileImageKey !== ad.desktopImageKey) {
      await deleteImageIfUnused(ad.mobileImageKey);
    }
    res.json({ message: 'تم حذف الإعلان' });
    auditAdmin(req, {
      action: 'حذف إعلان صفحة رئيسية',
      entity: 'homepageAd',
      entityLabel: ad.title,
      entityId: ad._id,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
