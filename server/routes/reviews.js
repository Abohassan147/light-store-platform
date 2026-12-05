import { Router } from 'express';
import mongoose from 'mongoose';
import Service from '../models/Service.js';
import ServiceReview from '../models/ServiceReview.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { requireUser } from '../middleware/auth.js';
import { canUserReview } from '../lib/ratings.js';

// Signed-in review endpoints. Public reads live in routes/public.js
// (GET /api/services/:slug/reviews) — this router only carries what needs an
// authenticated customer: the eligibility check and the submission itself.
// Spam is held off by three layers: verified purchase required here, the
// unique {user, order, service} index on the model, and admin moderation
// before anything becomes public (plus the rate limiters in server.js).
const router = Router();
router.use(requireUser);

// GET /api/reviews/eligibility/:serviceId — may THIS user review THIS
// service, and against which order? existingReview lets the UI show the
// customer their own pending/approved/rejected state instead of the form.
router.get('/eligibility/:serviceId', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.serviceId)) {
      return res.status(400).json({ message: 'معرّف الخدمة غير صالح' });
    }
    const serviceId = new mongoose.Types.ObjectId(req.params.serviceId);
    const [verdict, existingReview] = await Promise.all([
      canUserReview({ userId: req.userId, serviceId }),
      ServiceReview.findOne({ user: req.userId, service: serviceId })
        .select('rating comment status createdAt')
        .sort({ createdAt: -1 }),
    ]);
    res.json({
      eligible: verdict.eligible,
      orderId: verdict.orderId,
      existingReview: existingReview || null,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/reviews — { serviceId, orderId, rating, comment } → pending.
// Everything is re-verified server-side: the order must belong to the
// caller, be delivered/completed, and actually contain the service.
router.post('/', async (req, res, next) => {
  try {
    const { serviceId, orderId, comment = '' } = req.body || {};
    if (!mongoose.isValidObjectId(serviceId) || !mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({ message: 'بيانات المراجعة غير صالحة' });
    }
    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ message: 'التقييم يجب أن يكون بين نجمة واحدة و5 نجوم' });
    }

    const service = await Service.findById(serviceId).select('_id title');
    if (!service) return res.status(404).json({ message: 'الخدمة غير موجودة' });

    // Proof of purchase: the caller's own delivered/completed order that
    // contains this service (cart lines or the legacy top-level field)
    const order = await Order.findOne({
      _id: orderId,
      user: req.userId,
      status: { $in: ['delivered', 'completed'] },
      $or: [{ 'items.service': service._id }, { service: service._id }],
    }).select('_id');
    if (!order) {
      return res.status(403).json({
        message: 'يمكنك تقييم الخدمة فقط بعد استلام طلب مكتمل يتضمنها',
      });
    }

    const author = await User.findById(req.userId).select('username globalName');

    let review;
    try {
      review = await ServiceReview.create({
        service: service._id,
        user: req.userId,
        order: order._id,
        rating,
        comment: String(comment).slice(0, 1000),
        status: 'pending',
        authorName: author?.globalName || author?.username || '',
      });
    } catch (err) {
      // The unique {user, order, service} index is the double-submit lock
      if (err?.code === 11000) {
        return res.status(409).json({ message: 'قيّمت هذه الخدمة من هذا الطلب مسبقاً' });
      }
      throw err;
    }

    res.status(201).json({
      review: {
        _id: review._id,
        rating: review.rating,
        comment: review.comment,
        status: review.status,
        createdAt: review.createdAt,
      },
      message: 'شكراً لك! تقييمك قيد المراجعة وسيظهر بعد اعتماده من الإدارة',
    });
  } catch (err) {
    next(err);
  }
});

export default router;
