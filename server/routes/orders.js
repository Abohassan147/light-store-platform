import { Router } from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Service from '../models/Service.js';
import User from '../models/User.js';
import SiteSettings from '../models/SiteSettings.js';
import SitePolicy from '../models/SitePolicy.js';
import { requireUser } from '../middleware/auth.js';
import { stripe, stripeEnabled } from '../lib/stripe.js';
import { resolveCurrency } from '../lib/currency.js';
import { computeCartPricing, convertPricingResult, isServicePayable, toMinorUnits, minPayable } from '../lib/pricing.js';
import { getRate, convertFromUsd } from '../lib/fx.js';
import { checkCouponForOrder } from '../lib/coupons.js';
import { resolveAbuseLimits, checkOrderAbuseLimits, countOpenTicketSlots } from '../lib/abuseLimits.js';
import { quantityIssueInfo } from '../lib/cart.js';
import {
  stockIssueInfo,
  reserveStock,
  releaseReservedLines,
  releaseOrderStock,
  STOCK_RESERVATION_MS,
} from '../lib/stock.js';
import { normalizeOrderRequest } from '../lib/cartRequest.js';
import { orderItems, orderItemsLabel } from '../lib/orderItems.js';
import { notifyNewOrder } from '../lib/notify.js';
import {
  ensureOrderTicket,
  releaseTicketCreationClaim,
  TICKET_CREATE_CLAIM_STALE_MS,
} from '../lib/orderTickets.js';
import { grantPendingRole } from '../lib/orderRoles.js';
import {
  logOrderCreated,
  logCheckoutSession,
  logCheckoutSessionFailed,
  logOrderTicketLifecycle,
  logError,
} from '../lib/discordLog.js';

const router = Router();
router.use(requireUser);

// Floor for the atomic claim below. The admin-tunable cooldown may legitimately
// be 0 ("no waiting period"), but the claim is doing two jobs: the business
// cooldown AND the double-submit guard. This keeps the second one alive at all
// settings — two tabs firing at once is a correctness problem, not a policy.
const DOUBLE_SUBMIT_GUARD_MS = 3000;

// The ONE place customer checkout sessions are created. Charges the order's
// snapshotted amount/currency (never the live service price) and stamps the
// order's pricingVersion into the metadata so the webhook can refuse
// payments made on a stale session after an admin re-priced the order.
function checkoutClientUrl() {
  return (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');
}

// What Stripe shows as the product. One item → the service title, exactly as
// before. Several → the order number plus a count, with the itemization in the
// description.
function cartProductName(order) {
  const items = orderItems(order);
  if (items.length <= 1) {
    return items[0]?.serviceSnapshot?.title || 'Light Store';
  }
  return `طلب ${order.orderNumber} — ${items.length} خدمات`;
}

// "تصميم شعار ×2 · إعداد سيرفر" — Stripe caps a description at 1000 chars
function cartLineSummary(order) {
  const items = orderItems(order);
  if (items.length <= 1) return undefined;
  return items
    .map((i) => `${i.serviceSnapshot?.title || 'خدمة'}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
    .join(' · ')
    .slice(0, 1000);
}

async function createCheckoutSessionForOrder(order, extraMetadata = {}) {
  const clientUrl = checkoutClientUrl();
  const metadata = {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    userId: order.user.toString(),
    serviceId: order.service.toString(),
    itemCount: String(order.itemCount || orderItems(order).length),
    totalUnits: String(order.totalUnits || 0),
    pricingVersion: String(order.pricingVersion ?? 1),
    ...extraMetadata,
  };
  // ONE aggregate line item, deliberately — see the comment on verifyPaidSession
  // in lib/pricing.js. Exact reconciliation between Σ(unit_amount × quantity)
  // and a cart-level coupon is impossible without a Stripe coupon object or a
  // negative line (which Stripe forbids); charging the single snapshotted total
  // keeps `amount_total === toMinorUnits(order.amount)` true by construction.
  // The customer sees the itemization in the cart, the ticket and their order page.
  return stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        price_data: {
          currency: order.currency,
          product_data: {
            name: cartProductName(order),
            description: cartLineSummary(order),
          },
          // Snapshotted, server-computed amount — never anything from the client
          unit_amount: toMinorUnits(order.amount, order.currency),
        },
        quantity: 1,
      },
    ],
    success_url: `${clientUrl}/orders/${order._id}/success`,
    cancel_url: `${clientUrl}/orders/${order._id}/cancel`,
    metadata,
    // Mirrored on the PaymentIntent so payment_intent.* webhook events
    // can be traced back to the order too
    payment_intent_data: { metadata },
  });
}

// A multiselect answer is STORED as one string joined with this separator, so
// nothing downstream (order table, Discord embed, admin panel, exports) has
// to learn a second answer shape. Arabic comma + space reads naturally in the
// Arabic-first UI and is unlikely to appear inside an option label.
export const MULTI_ANSWER_SEPARATOR = '، ';

// Validates submitted answers against the service's orderQuestions.
// Only known questions are kept; required ones must be answered;
// select answers must be one of the defined options; multiselect answers
// arrive as an ARRAY of options (each validated) and are stored joined.
// `serviceTitle` is appended ONLY when supplied (multi-line carts, where the
// customer has to know WHICH service the field belongs to) — single-service
// messages stay byte-identical to what they have always been.
// Exported for tests (test/errorCodes.test.js, test/multiselectQuestions.test.js)
// — the route is the only runtime caller.
export function validateAnswers(questions = [], answers = [], { serviceTitle = '' } = {}) {
  // Raw values are kept as submitted (string OR array) and normalised per
  // question type below — a text question given an array must still yield a
  // string, and a multiselect given a bare string is one selection.
  const submitted = new Map(
    (Array.isArray(answers) ? answers : []).map((a) => [String(a?.question || ''), a?.answer])
  );
  const where = serviceTitle ? ` — خدمة «${serviceTitle}»` : '';

  const required = (q) => {
    const err = new Error(`حقل "${q.label}" مطلوب${where}`);
    err.status = 400;
    // Separate cart/single codes so each catalog template is byte-identical
    // to its Arabic message (the cart one carries the service name).
    err.code = serviceTitle ? 'cart_answer_required' : 'answer_required';
    err.params = { label: q.label, serviceTitle };
    return err;
  };
  const invalid = (q) => {
    const err = new Error(`قيمة غير صالحة لحقل "${q.label}"${where}`);
    err.status = 400;
    err.code = serviceTitle ? 'cart_answer_invalid_option' : 'answer_invalid_option';
    err.params = { label: q.label, serviceTitle };
    return err;
  };
  const asText = (raw) =>
    (Array.isArray(raw) ? raw.map((v) => String(v ?? '')).join(MULTI_ANSWER_SEPARATOR) : String(raw ?? ''))
      .slice(0, 2000)
      .trim();

  const clean = [];
  for (const q of questions) {
    const raw = submitted.get(q.label);

    if (q.type === 'multiselect' && q.options?.length) {
      const picked = (Array.isArray(raw) ? raw : [raw])
        .map((v) => String(v ?? '').trim())
        .filter(Boolean);
      if (picked.some((v) => !q.options.includes(v))) throw invalid(q);
      // Emit in the admin's option order (stable, dedupes repeats) so two
      // customers ticking the same boxes produce identical stored answers.
      const ordered = q.options.filter((opt) => picked.includes(opt));
      if (!ordered.length) {
        if (q.required) throw required(q);
        continue;
      }
      clean.push({ question: q.label, answer: ordered.join(MULTI_ANSWER_SEPARATOR).slice(0, 2000) });
      continue;
    }

    const value = asText(raw);
    if (q.required && !value) throw required(q);
    if (value && q.type === 'select' && q.options?.length && !q.options.includes(value)) {
      throw invalid(q);
    }
    if (value) clean.push({ question: q.label, answer: value });
  }
  return clean;
}

// Snapshot of a service AT ORDER TIME. Re-mapping or renaming the service
// later must never change what an existing order shows, grants or revokes.
const snapshotService = (service, currency) => ({
  title: service.title,
  slug: service.slug,
  category: service.category?.name || '',
  price: service.price,
  priceType: service.priceType,
  currency: currency || resolveCurrency(),
  discordRoleId: service.discordRoleId || '',
});

// POST /api/orders — create an order (quote flow or Stripe checkout flow)
router.post('/', async (req, res, next) => {
  try {
    const { customerNote = '', couponCode = '', acceptedTerms, acceptedRefundPolicy } =
      req.body || {};

    // Step 1: shape + quantity sanity. Pure, and BEFORE any DB access, so an
    // absurd cart is refused without costing a query.
    const request = normalizeOrderRequest(req.body);
    if (!request.ok) {
      return res
        .status(400)
        .json({ message: request.message, code: request.code, params: request.params });
    }

    // Hard gate: no acceptance → no order, no Stripe session, nothing.
    // Strict === true so missing, false, "true" or 1 are all rejected.
    if (acceptedTerms !== true || acceptedRefundPolicy !== true) {
      return res.status(400).json({
        message: 'يجب الموافقة على شروط الخدمة وسياسة الاسترجاع قبل إرسال الطلب',
        code: 'terms_not_accepted',
      });
    }

    // Load every line's service, preserving the order the customer sent
    const services = await Service.find({
      _id: { $in: request.lines.map((l) => l.serviceId) },
    }).populate('category', 'name');
    const byId = new Map(services.map((s) => [String(s._id), s]));

    const cartLines = [];
    for (const line of request.lines) {
      const service = byId.get(line.serviceId);
      if (!service) {
        return res.status(404).json({ message: 'الخدمة غير موجودة', code: 'service_not_found' });
      }
      if (!service.available) {
        return res.status(400).json({
          message: request.isMultiLine
            ? `خدمة «${service.title}» غير متاحة حالياً — أزلها من سلتك`
            : 'هذه الخدمة غير متاحة حالياً',
          code: request.isMultiLine ? 'cart_service_unavailable' : 'service_unavailable',
          params: { title: service.title },
        });
      }
      // A MULTI-LINE order charges one Stripe session, so every line in it
      // must be payable. A single line is the single-service flow — the order
      // page sends items[] too — and a quote/starts_from service there is
      // priced by hand per order, exactly as it always was.
      if (request.isMultiLine && !isServicePayable(service, { stripeEnabled })) {
        return res.status(400).json({
          message: `خدمة «${service.title}» تُطلب بشكل منفصل (تسعير حسب الطلب) — أزلها من السلة`,
          code: 'cart_line_not_payable',
          params: { title: service.title },
        });
      }
      const qtyIssue = quantityIssueInfo(service, line.quantity);
      if (qtyIssue) {
        return res
          .status(400)
          .json({ message: qtyIssue.message, code: qtyIssue.code, params: qtyIssue.params });
      }

      // Stock gate (advisory read — the authoritative check is the atomic
      // reservation right before Order.create; this one just refuses the
      // obviously-sold-out line without burning the cooldown claim)
      const stockProblem = stockIssueInfo(service, line.quantity);
      if (stockProblem) {
        return res.status(400).json({
          message: stockProblem.message,
          code: stockProblem.code,
          params: stockProblem.params,
        });
      }

      let answers;
      try {
        // Only name the service when there is more than one — otherwise the
        // message would change for the existing single-service flow
        answers = validateAnswers(service.orderQuestions, line.answers, {
          serviceTitle: request.lines.length > 1 ? service.title : '',
        });
      } catch (err) {
        if (err.status === 400) {
          return res
            .status(400)
            .json({ message: err.message, code: err.code, params: err.params });
        }
        throw err;
      }

      cartLines.push({ service, quantity: line.quantity, answers });
    }

    // The FIRST line doubles as the legacy top-level service: every legacy
    // field on the order keeps being written from it, so admin views,
    // analytics, tickets and the role paths need no change.
    const service = cartLines[0].service;
    const cleanAnswers = cartLines[0].answers;

    // Snapshot the active policy versions — the order keeps this proof
    // even if the policies are edited later.
    const activePolicies = await SitePolicy.find({ isActive: true }).select('key version');
    const policyVersions = Object.fromEntries(activePolicies.map((p) => [p.key, p.version]));
    if (policyVersions.terms == null || policyVersions.refund == null) {
      console.error('Active policies missing — run "node seed.js" to seed terms/refund policies');
      return res.status(500).json({
        message: 'تعذر إتمام الطلب حالياً — يرجى المحاولة لاحقاً أو التواصل مع الإدارة',
        code: 'order_temporarily_unavailable',
      });
    }

    const settings = await SiteSettings.getSingleton();

    // Per-customer abuse gate — BEFORE any write, before the Discord ticket
    // and before Stripe. The IP-keyed limiters in server.js are the outer
    // wall; these caps exist because what an order actually costs (a private
    // channel staff must read, an open Stripe session, a coupon reservation)
    // is per-account, not per-IP.
    const customer = await User.findById(req.userId).select('username globalName discordId locale');
    const limits = resolveAbuseLimits(settings);
    const gate = await checkOrderAbuseLimits({
      userId: req.userId,
      discordId: customer?.discordId || '',
      limits,
    });
    // Returned, never thrown: the central error handler rewrites any thrown
    // 4xx into the generic 'بيانات غير صالحة', which would erase the one thing
    // that makes these limits usable — telling the customer what to do next.
    if (!gate.ok) {
      return res
        .status(gate.status)
        .json({ message: gate.message, code: gate.code, params: gate.params });
    }

    // Online payment only when the SHARED payable rule says so — the same
    // rule the public API exposes as `payable`, so the storefront and the
    // server can never disagree. Everything else goes through the quote flow.
    // A cart already proved every line payable above.
    const payable = cartLines.every((l) => isServicePayable(l.service, { stripeEnabled }));

    // Coupon: the CODE is the only thing taken from the client — the coupon
    // document, all validation and every amount come from the server.
    let coupon = null;
    if (String(couponCode || '').trim()) {
      if (!payable) {
        return res.status(400).json({
          message: 'أكواد الخصم متاحة فقط للخدمات التي تدعم الدفع الإلكتروني',
          code: 'coupon_requires_payable',
        });
      }
      const check = await checkCouponForOrder({
        code: couponCode,
        cartItems: cartLines,
        userId: req.userId,
      });
      if (!check.ok) {
        return res
          .status(400)
          .json({ message: check.message, code: check.code, params: check.params });
      }
      coupon = check.coupon;
    }

    // Presentment currency for this order — resolved once here, then frozen
    // on the order forever (snapshots, Stripe session, webhook verification).
    let currency = resolveCurrency(req);
    let fxRate = getRate(currency) ?? 1;

    // Full breakdown — Stripe is always charged finalPrice, never anything
    // sent from the frontend. One engine for one line and for ten. The math
    // runs in the USD base; the presentment conversion happens exactly once,
    // on the finished result.
    let pricing = null;
    let pricingUsd = null;
    if (payable) {
      const cart = computeCartPricing({ items: cartLines, coupon });
      if (!cart.ok) {
        return res.status(400).json({ message: cart.message, code: cart.code, params: cart.params });
      }
      pricingUsd = cart;
      // Stripe refuses charges under the presentment currency's minimum — a
      // total that tiny falls back to the USD base instead of failing at
      // checkout (edge case: sub-dollar totals in high-minimum currencies).
      const converted = convertFromUsd(cart.finalPrice, currency);
      if (currency !== 'usd' && (converted == null || converted < minPayable(currency))) {
        currency = 'usd';
        fxRate = 1;
      }
      pricing = convertPricingResult(cart, fxRate);
    }

    // items[] is written for EVERY order — cart, single service and quote —
    // so there is one shape to read going forward. The legacy top-level fields
    // below are still written from line 0, so nothing that reads them changes.
    const items = cartLines.map((line, i) => ({
      service: line.service._id,
      serviceSnapshot: snapshotService(line.service, currency),
      quantity: line.quantity,
      answers: line.answers,
      pricing: pricing
        ? {
            unitBasePrice: pricing.items[i].unitBasePrice,
            unitPrice: pricing.items[i].unitPrice,
            serviceDiscountApplied: pricing.items[i].serviceDiscountApplied,
            serviceDiscountPercent: pricing.items[i].serviceDiscountPercent,
            lineBase: pricing.items[i].lineBase,
            lineServiceDiscountAmount: pricing.items[i].lineServiceDiscountAmount,
            lineCouponDiscountAmount: pricing.items[i].lineCouponDiscountAmount,
            lineTotal: pricing.items[i].lineTotal,
          }
        : undefined,
    }));

    // Cooldown + double-submit claim. Counting queries are inherently racy, so
    // the last gate before the write is a single atomic op on the user
    // document: two tabs race, exactly one wins. Same discipline as every
    // other claim in this codebase (see grantServiceRole in lib/orderTickets.js),
    // including the release-on-failure below.
    // The counting caps above can overshoot by at most one under a perfect
    // race; the next request is refused. Acceptable for an abuse limit.
    const cooldownMs = Math.max(limits.orderCooldownSeconds * 1000, DOUBLE_SUBMIT_GUARD_MS);
    const claim = await User.findOneAndUpdate(
      {
        _id: req.userId,
        $or: [{ lastOrderAt: null }, { lastOrderAt: { $lte: new Date(Date.now() - cooldownMs) } }],
      },
      { $set: { lastOrderAt: new Date() } }
    ).select('lastOrderAt');
    if (!claim) {
      return res.status(429).json({
        message: `أرسلت طلباً قبل قليل — انتظر ${Math.ceil(cooldownMs / 1000)} ثانية قبل إرسال طلب جديد`,
        code: 'order_cooldown',
        params: { seconds: Math.ceil(cooldownMs / 1000) },
      });
    }
    // Frees the customer to retry immediately when the order never happened
    const releaseClaim = () =>
      User.updateOne({ _id: req.userId }, { $set: { lastOrderAt: claim.lastOrderAt } }).catch(
        () => {}
      );

    // Stock reservation — the authoritative take, AFTER the cooldown claim
    // (so a double submit can't reserve twice) and BEFORE Order.create.
    // Atomic per line with rollback inside reserveStock; a failure here means
    // someone bought the last units between the advisory check above and now.
    const reservation = await reserveStock(cartLines);
    if (!reservation.ok) {
      await releaseClaim();
      return res.status(400).json({
        message: reservation.message,
        code: reservation.code,
        params: reservation.params,
      });
    }

    const orderPayload = {
      user: req.userId,
      items,
      itemCount: items.length,
      totalUnits: items.reduce((sum, item) => sum + item.quantity, 0),
      // --- Legacy mirror of items[0], still written for every order ---
      // Deliberately the real first service, never a synthetic "cart" title:
      // the best-sellers report in routes/admin.js groups on these fields and
      // a placeholder would poison it.
      service: service._id,
      serviceSnapshot: snapshotService(service, currency),
      customerNote: String(customerNote).slice(0, 2000),
      answers: cleanAnswers,
      status: payable ? 'pending_payment' : 'quote_requested',
      paymentProvider: payable ? 'stripe' : 'none',
      paymentStatus: payable ? 'pending' : 'not_required',
      amount: payable ? pricing.finalPrice : 0,
      // Starts the 24h auto-cancel clock (lib/orderExpiry.js) for payable orders
      pendingPaymentSince: payable ? new Date() : null,
      pricing: payable
        ? {
            basePrice: pricing.basePrice,
            serviceDiscountApplied: pricing.serviceDiscountApplied,
            serviceDiscountPercent: pricing.serviceDiscountPercent,
            serviceDiscountAmount: pricing.serviceDiscountAmount,
            couponDiscountAmount: pricing.couponDiscountAmount,
            finalPrice: pricing.finalPrice,
          }
        : undefined,
      // Snapshot only when the coupon actually reduced the price — a coupon
      // beaten by a better direct discount is not consumed
      coupon:
        payable && coupon && pricing.couponApplied
          ? {
              couponId: coupon._id,
              code: coupon.code,
              type: coupon.type,
              value: coupon.value,
              discountAmount: pricing.couponDiscountAmount,
              usageCounted: false,
            }
          : undefined,
      // Reservation snapshot — only when at least one line actually tracks
      // stock; every other order keeps the schema defaults (no lines, no
      // expiry, invisible to the sweeper's partial index)
      stockReservation: reservation.lines.length
        ? {
            lines: reservation.lines,
            reservedAt: new Date(),
            expiresAt: new Date(Date.now() + STOCK_RESERVATION_MS),
            released: false,
            committed: false,
          }
        : undefined,
      currency,
      amountUsd: payable ? pricingUsd.finalPrice : null,
      fxRate: payable ? fxRate : null,
      discordTicketUrl: settings.discordTicketUrl || '',
      policyAcceptance: {
        acceptedTerms: true,
        acceptedRefundPolicy: true,
        termsVersion: policyVersions.terms,
        refundVersion: policyVersions.refund,
        privacyVersion: policyVersions.privacy ?? null,
        acceptableUseVersion: policyVersions['acceptable-use'] ?? null,
        supportVersion: policyVersions.support ?? null,
        cookiesVersion: policyVersions.cookies ?? null,
        acceptedAt: new Date(),
        ipAddress: req.ip || '',
        userAgent: req.get('user-agent') || '',
      },
    };

    let order;
    try {
      const orderNumber = await Order.nextOrderNumber();
      order = await Order.create({ orderNumber, ...orderPayload });
    } catch (err) {
      await releaseClaim();
      // The reservation never made it onto an order document — hand the
      // units straight back so a validation failure can't strand them
      await releaseReservedLines(reservation.lines);
      throw err;
    }

    // Record the currency + language the customer actually ordered with as
    // their saved preferences (fire-and-forget — never blocks the order).
    // locale also drives the language of their Discord order notifications.
    User.updateOne(
      { _id: req.userId },
      { $set: { preferredCurrency: currency, locale: req.locale === 'en' ? 'en' : 'ar' } }
    ).catch(() => {});
    // Mirror that stamp on the in-memory doc so the Discord ticket created
    // below speaks the language of THIS order, not of the previous login.
    if (customer) customer.locale = req.locale === 'en' ? 'en' : 'ar';

    const customerName = customer?.globalName || customer?.username;

    // Discord bot: QUOTE orders get their ticket right away — a filled quote
    // form is a real request, and the ticket is where the price lands.
    // Payable orders get NO channel here: their ticket is created by the
    // Stripe webhook after the payment succeeds (lib/orderTickets.js
    // onOrderPaid), so an abandoned checkout never opens an empty ticket.
    let ticketNotice = '';
    let notInGuild = false;
    let ticketCreated = false;
    if (!payable) {
      const ensured = await ensureOrderTicket(order, service, customer, { kind: 'quote' });
      ticketCreated = ensured.created;
      if (!ensured.created) {
        if (ensured.notInGuild) {
          notInGuild = true;
          // Point the customer at the server invite when one is configured
          const invite = settings.discordInviteUrl || '';
          ticketNotice = invite
            ? `لم نجد حسابك في سيرفر الديسكورد — انضم أولاً عبر ${invite} ثم افتح تذكرة برقم طلبك`
            : 'لم نجد حسابك في سيرفر الديسكورد — انضم للسيرفر أولاً ثم افتح تذكرة برقم طلبك';
        }
        if (ensured.conversationCreated) {
          ticketNotice = notInGuild
            ? `${ticketNotice}. كما فتحنا لك محادثة داخل الموقع لمتابعة طلبك`
            : 'فتحنا لك محادثة داخل الموقع لمتابعة طلبك — ستجدها بأيقونة المحادثة أسفل الصفحة';
        }
      }
    }

    // Pending Order role — fire-and-forget: idempotent inside (atomic claim),
    // logs to the roles log, and can never fail the order
    grantPendingRole(order, customer).catch((err) =>
      console.warn('Pending role flow failed:', err.message)
    );

    // Orders-log: payable orders log as "طلب جديد — دفع مباشر", everything
    // else as "طلب تسعير جديد". Legacy Discord webhook stays the fallback
    // when the bot/channel is unavailable.
    // Describes the whole cart ("تصميم شعار ×2 + إعداد سيرفر"); a single-item
    // order still logs exactly its service title
    const orderLabel = orderItemsLabel(order);
    logOrderCreated(order, { serviceTitle: orderLabel, customerName, payable, notInGuild })
      .then((sent) => {
        if (!sent) notifyNewOrder(order, orderLabel, customerName);
      })
      .catch(() => notifyNewOrder(order, orderLabel, customerName));

    if (payable) {
      try {
        const session = await createCheckoutSessionForOrder(order);
        order.stripeSessionId = session.id;
        await order.save();
        // Payment-log AFTER the state is saved — Discord never shows a state
        // that isn't persisted yet
        logCheckoutSession(order, session.id).catch(() => {});
        return res
          .status(201)
          .json({ order: sanitizeOrderForCustomer(order), checkoutUrl: session.url });
      } catch (err) {
        // The order must survive a Stripe failure — but the failure stays
        // visible: no silent fallback that hides it behind a ticket success
        console.error('Stripe session creation failed:', err.message);
        order.status = 'payment_failed';
        order.paymentStatus = 'failed';
        order.paymentFailureReason = String(err.message || 'Stripe session creation failed').slice(0, 500);
        await order.save();
        // No open checkout → nothing to hold units for. A later successful
        // retry-payment re-takes them at commit time (lib/stock.js).
        await releaseOrderStock(order).catch(() => {});
        logCheckoutSessionFailed(order, err.message).catch(() => {});
        logError({
          module: 'routes/orders.js',
          operation: 'create Stripe checkout session',
          err,
          ref: order.orderNumber,
        }).catch(() => {});
        return res.status(201).json({
          order: sanitizeOrderForCustomer(order),
          discordTicketUrl: order.discordTicketUrl || settings.discordTicketUrl || '',
          message:
            'تعذر إنشاء جلسة الدفع — طلبك مسجل ويمكنك إعادة محاولة الدفع من صفحة الطلب في حسابك',
        });
      }
    }

    const finalTicketUrl = order.discordTicketUrl || settings.discordTicketUrl || '';
    // `ticketCreated` tells the storefront whether `discordTicketUrl` is the
    // order's OWN auto-created channel (→ "go to your ticket") or just the
    // generic ticket-panel link (→ "open a ticket yourself").
    res.status(201).json({
      order: sanitizeOrderForCustomer(order),
      discordTicketUrl: finalTicketUrl,
      ticketCreated,
      message:
        ticketNotice ||
        (finalTicketUrl ? '' : 'رابط التذاكر غير متوفر حالياً — تواصل مع الإدارة عبر سيرفر الديسكورد'),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/:id/retry-payment — new Checkout session for an unpaid
// Stripe order. Never available once an order is paid/completed/refunded.
router.post('/:id/retry-payment', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح', code: 'invalid_order_id' });
    }
    if (!stripeEnabled) {
      return res
        .status(503)
        .json({ message: 'الدفع الإلكتروني غير متاح حالياً', code: 'stripe_disabled' });
    }

    const order = await Order.findOne({ _id: req.params.id, user: req.userId });
    if (!order) {
      return res.status(404).json({ message: 'الطلب غير موجود', code: 'order_not_found' });
    }

    if (order.paymentProvider !== 'stripe') {
      return res
        .status(400)
        .json({ message: 'هذا الطلب لا يُدفع إلكترونياً', code: 'order_not_online_payable' });
    }
    if (
      !['pending', 'failed', 'cancelled'].includes(order.paymentStatus) ||
      !['pending_payment', 'payment_failed', 'cancelled'].includes(order.status)
    ) {
      return res.status(400).json({
        message: 'لا يمكن إعادة الدفع لهذا الطلب في حالته الحالية',
        code: 'retry_state_invalid',
      });
    }

    // The price is LOCKED to what the order was created/approved with:
    // the pricing snapshot first, the stored amount for legacy orders.
    // Retrying never reprices from today's service data — a service price
    // change after the order exists must not change what the customer pays.
    let amount;
    if (order.pricing?.finalPrice > 0) {
      amount = order.pricing.finalPrice;
    } else if (order.amount > 0) {
      amount = order.amount;
    } else {
      return res.status(400).json({
        message: 'لم يُحدد سعر لهذا الطلب بعد — بانتظار اعتماد السعر من الإدارة',
        code: 'no_price_yet',
      });
    }

    // Double-click / duplicate-tab protection: if the current checkout
    // session is still open for the CURRENT pricing version, reuse it
    // instead of stacking a new one.
    if (order.stripeSessionId) {
      try {
        const existing = await stripe.checkout.sessions.retrieve(order.stripeSessionId);
        if (
          existing?.status === 'open' &&
          existing?.url &&
          String(existing.metadata?.pricingVersion ?? '') === String(order.pricingVersion ?? 1)
        ) {
          logCheckoutSession(order, existing.id, { reused: true }).catch(() => {});
          return res.json({ checkoutUrl: existing.url });
        }
      } catch {
        // Unknown/stale session — fall through and create a fresh one
      }
    }

    // The product name comes from the order's own snapshots, so a retry names
    // the whole cart rather than just the first service — and saves a query.
    order.amount = amount;
    // A retry must charge in the order's own snapshotted currency — never
    // re-resolve against the store default, which may have changed since.
    // 'usd' matches the schema default for pre-currency legacy orders.
    order.currency = order.currency || 'usd';
    const session = await createCheckoutSessionForOrder(order, { retry: 'true' });

    order.stripeSessionId = session.id;
    order.stripePaymentIntentId = '';
    order.paymentStatus = 'pending';
    order.status = 'pending_payment';
    // The customer reopened the payment window — restart the 24h auto-cancel clock
    order.pendingPaymentSince = new Date();
    order.paymentFailureReason = '';
    // validateModifiedOnly: pre-policy-acceptance orders must still be retryable
    await order.save({ validateModifiedOnly: true });
    logCheckoutSession(order, session.id, { retry: true }).catch(() => {});

    res.json({ checkoutUrl: session.url });
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/:id/reopen-ticket — customer-facing way back into an
// auto-closed (abandoned) or otherwise closed quote ticket. Recreates the
// Discord channel (or the in-site conversation fallback) via the SAME atomic
// ticket-creation claim used after payment, so two devices pressing the
// button at once can never open two channels.
const MAX_TICKET_REOPENS = 3;

router.post('/:id/reopen-ticket', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح', code: 'invalid_order_id' });
    }
    const order = await Order.findOne({ _id: req.params.id, user: req.userId });
    if (!order) {
      return res.status(404).json({ message: 'الطلب غير موجود', code: 'order_not_found' });
    }

    // Another device may have just reopened it — hand back the live channel
    if (order.discordTicketChannelId && !order.ticketClosedAt) {
      return res.json({
        message: 'التذكرة مفتوحة بالفعل',
        discordTicketUrl: order.discordTicketUrl || '',
      });
    }

    const reopenable =
      order.status === 'abandoned' ||
      (order.ticketClosedAt && ['quote_requested', 'pending_payment'].includes(order.status));
    if (!reopenable) {
      return res.status(400).json({
        message: 'لا يمكن إعادة فتح تذكرة لهذا الطلب في حالته الحالية',
        code: 'reopen_not_allowed',
      });
    }
    if ((order.ticketReopenCount || 0) >= MAX_TICKET_REOPENS) {
      return res.status(400).json({
        message: `تجاوزت حد إعادة الفتح (${MAX_TICKET_REOPENS} مرات) — تواصل معنا عبر سيرفر الديسكورد`,
        code: 'reopen_limit',
        params: { limit: MAX_TICKET_REOPENS },
      });
    }

    // Same open-slot budget as creating a new order/conversation
    const settings = (await SiteSettings.findOne()) || {};
    const limits = resolveAbuseLimits(settings);
    if (limits.maxOpenTickets > 0) {
      const customerForCount = await User.findById(req.userId).select('discordId');
      const openTickets = await countOpenTicketSlots(req.userId, customerForCount?.discordId || '');
      if (openTickets >= limits.maxOpenTickets) {
        return res.status(400).json({
          message: `لديك ${openTickets} تذاكر أو محادثات مفتوحة — أغلق إحداها قبل إعادة فتح هذا الطلب (الحد ${limits.maxOpenTickets})`,
          code: 'open_tickets',
          params: { count: openTickets, limit: limits.maxOpenTickets },
        });
      }
    }

    // ONE atomic claim: validates the reopenable state again, takes the
    // ticket-creation claim (with the stale-recovery window) and resets every
    // closed-ticket field in a single operation. A concurrent press from a
    // second device misses this and gets reopen_in_progress.
    const now = new Date();
    const staleClaim = new Date(now.getTime() - TICKET_CREATE_CLAIM_STALE_MS);
    const claimed = await Order.findOneAndUpdate(
      {
        _id: order._id,
        user: req.userId,
        ticketReopenCount: { $lt: MAX_TICKET_REOPENS },
        $and: [
          {
            $or: [
              { status: 'abandoned' },
              {
                ticketClosedAt: { $ne: null },
                status: { $in: ['quote_requested', 'pending_payment'] },
              },
            ],
          },
          {
            $or: [
              { ticketCreateClaimedAt: null },
              { ticketCreateClaimedAt: { $lt: staleClaim } },
            ],
          },
        ],
      },
      {
        $set: {
          ticketCreateClaimedAt: now,
          discordTicketChannelId: '',
          discordTicketUrl: '',
          ticketClosedAt: null,
          ticketClosedBy: '',
          ticketAutoClosedAt: null,
          ticketReminderStage: 0,
          ticketReopenedAt: now,
          ...(order.status === 'abandoned' ? { status: 'quote_requested' } : {}),
        },
        $inc: { ticketReopenCount: 1 },
      },
      { new: true }
    );
    if (!claimed) {
      return res.status(409).json({
        message: 'جاري إعادة فتح التذكرة بالفعل — حدّث الصفحة بعد لحظات',
        code: 'reopen_in_progress',
      });
    }

    const [service, customer] = await Promise.all([
      Service.findById(claimed.service),
      User.findById(req.userId),
    ]);
    const ensured = await ensureOrderTicket(claimed, service, customer, { kind: 'quote' });
    await releaseTicketCreationClaim(claimed._id);

    if (!ensured.created && !ensured.conversationCreated) {
      return res.status(503).json({
        message: 'تعذر إعادة فتح التذكرة حالياً — حاول مجدداً لاحقاً أو تواصل معنا عبر السيرفر',
        code: 'reopen_failed',
      });
    }

    logOrderTicketLifecycle(
      claimed,
      ensured.created
        ? '🔓 أعاد العميل فتح تذكرة طلبه من الموقع'
        : '🔓 أعاد العميل فتح طلبه من الموقع — فُتحت محادثة داخل الموقع (لا قناة ديسكورد ممكنة)'
    ).catch(() => {});

    res.json({
      message: ensured.created
        ? 'أُعيد فتح تذكرتك ✔'
        : 'أُعيد فتح طلبك — فتحنا لك محادثة داخل الموقع لمتابعته',
      order: sanitizeOrderForCustomer(claimed),
      discordTicketUrl: claimed.discordTicketUrl || '',
    });
  } catch (err) {
    next(err);
  }
});

// Internal fields never exposed on customer-facing order endpoints.
// Admin routes (routes/admin.js) intentionally keep full visibility.
const CUSTOMER_ORDER_HIDDEN =
  '-adminNotes -stripeSessionId -stripePaymentIntentId -policyAcceptance.ipAddress -policyAcceptance.userAgent -coupon.couponId -coupon.usageCounted -priceHistory -needsAdminReview -adminReviewReason';

// Sanitizes an in-memory order document (e.g. the freshly created one that is
// mutated in place during checkout) before returning it to the customer.
// Uses the exact same field set as CUSTOMER_ORDER_HIDDEN so create responses
// match the GET /my and GET /my/:id endpoints. Hoisted (function declaration)
// so the POST handlers above can call it. Never mutates the Mongoose document.
function sanitizeOrderForCustomer(order) {
  if (!order) return order;
  // toObject() already returns a detached deep copy for Mongoose docs; the
  // structuredClone fallback keeps plain-object inputs safe from nested mutation.
  const o = typeof order.toObject === 'function' ? order.toObject() : structuredClone(order);
  for (const token of CUSTOMER_ORDER_HIDDEN.split(' ')) {
    const parts = token.replace(/^-/, '').split('.');
    let ref = o;
    for (let i = 0; i < parts.length - 1 && ref; i += 1) ref = ref[parts[i]];
    if (ref) delete ref[parts[parts.length - 1]];
  }
  return o;
}

// GET /api/orders/my — current customer's orders
router.get('/my', async (req, res, next) => {
  try {
    const orders = await Order.find({ user: req.userId })
      .select(CUSTOMER_ORDER_HIDDEN)
      .populate('service', 'title slug')
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    next(err);
  }
});

// GET /api/orders/my/:id — one of the customer's own orders only
router.get('/my/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'معرّف الطلب غير صالح', code: 'invalid_order_id' });
    }
    const order = await Order.findOne({ _id: req.params.id, user: req.userId })
      .select(CUSTOMER_ORDER_HIDDEN)
      .populate('service', 'title slug');
    if (!order) {
      return res.status(404).json({ message: 'الطلب غير موجود', code: 'order_not_found' });
    }
    res.json(order);
  } catch (err) {
    next(err);
  }
});

export default router;
