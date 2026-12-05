// Locale-aware strings for the CUSTOMER-facing Discord content only: the
// order-ticket embed, the ticket welcome message and the paid-confirmation
// notice (lib/orderTickets.js). Staff/admin material — every log embed in
// lib/discordLog.js, the role logs in lib/orderRoles.js and the shared
// ticket panel — deliberately stays Arabic: the team works in Arabic.
//
// Dependency-free by design so it imports cleanly in unit tests.
//
// The Arabic strings here are the exact bytes the store has always sent —
// dt() with the default locale must be indistinguishable from the previous
// hardcoded literals (test/ticketEmbed.test.js pins that).

const STRINGS = {
  ar: {
    ticket: {
      title: '🎫 تذكرة الطلب {orderNumber}',
      orderNumber: 'رقم الطلب',
      service: 'الخدمة',
      services: 'الخدمات',
      serviceFallback: 'خدمة',
      serviceCount: 'عدد الخدمات',
      totalUnits: 'إجمالي القطع',
      orderStatus: 'حالة الطلب',
      paymentStatus: 'حالة الدفع',
      customerNote: 'ملاحظات العميل',
      orderDetails: 'تفاصيل الطلب',
      itemDetails: 'تفاصيل: {title}',
      adminPanel: 'لوحة الإدارة',
      truncated: 'بقية التفاصيل في لوحة الإدارة: {url}',
      welcome:
        'أهلاً <@{memberId}>! استلمنا طلبك وهذه تذكرتك الخاصة — فريقنا سيتواصل معك هنا.',
      closeButton: 'إغلاق التذكرة',
      andMore: '{title} وأكثر',
      topicSingle: 'طلب {orderNumber} — {title}',
      topicCart: 'طلب {orderNumber} — {label} ({count} خدمات)',
    },
    payment: {
      confirmed:
        '✅ تم تأكيد الدفع للطلب **{orderNumber}** عبر Stripe — سيبدأ فريقنا العمل على طلبك.',
    },
    // Order/payment status labels as shown to the CUSTOMER inside their
    // ticket embed. Byte-identical to STATUS_AR/PAY_AR in lib/discordLog.js
    // (the staff-log copies), kept separate so localizing one can never
    // change the other.
    status: {
      quote_requested: 'بانتظار التسعير',
      pending_payment: 'بانتظار الدفع',
      paid: 'مدفوع',
      in_progress: 'قيد التنفيذ',
      delivered: 'تم التسليم',
      completed: 'مكتمل',
      cancelled: 'ملغي',
      refunded: 'مسترجع',
      payment_failed: 'فشل الدفع',
      abandoned: 'مُغلق مؤقتًا — قابل لإعادة الفتح',
    },
    pay: {
      not_required: 'غير مطلوب',
      pending: 'بانتظار الدفع',
      paid: 'مدفوع ✅',
      failed: 'فشل الدفع',
      cancelled: 'ملغي',
      refunded: 'مسترجع',
    },
    // Inactivity follow-ups for quote tickets awaiting the customer
    // (lib/ticketInactivity.js). Deliberately gentle — never "سيتم إغلاق
    // تذكرتك"-style threats.
    inactivity: {
      reminder1:
        'أهلًا <@{memberId}>! ما زلنا جاهزين لمساعدتك في طلبك **{orderNumber}** — عندما تكون جاهزًا أرسل لنا التفاصيل هنا.',
      reminder2:
        '<@{memberId}> طلبك **{orderNumber}** ما زال محفوظًا لدينا — أرسل لنا ردك متى ما كنت جاهزًا ليبقى مفتوحًا.',
      closed:
        'أُغلق طلبك **{orderNumber}** مؤقتًا لعدم الرد — كل التفاصيل محفوظة ويمكنك إعادة فتحه في أي وقت من صفحة طلبك: {url}',
      closedDm:
        'أُغلقت تذكرة طلبك **{orderNumber}** مؤقتًا لعدم الرد. طلبك محفوظ ويمكنك إعادة فتحه من صفحة طلبك: {url}',
      reopened:
        'أهلًا بعودتك <@{memberId}>! أعدنا فتح طلبك **{orderNumber}** — نكمل من حيث توقفنا.',
    },
    // Farewell posted in the ticket right before it closes because the order
    // was cancelled (routes/admin.js status change → lib/ticketPanel.js).
    cancel: {
      closed:
        'أُلغي طلبك **{orderNumber}** ولذلك أُغلقت هذه التذكرة — إذا احتجت أي شيء آخر يسعدنا مساعدتك عبر تذكرة جديدة من السيرفر.',
    },
    // DM sent to a member when staff answer their pre-sale question from the
    // staff questions channel (lib/ticketPanel.js inquiry flow).
    inquiry: {
      answerDm:
        'أهلًا! هذه إجابة فريق LIGHT STORE على سؤالك:\n\n> {question}\n\n{answer}\n\nإذا كان لديك سؤال آخر يسعدنا مساعدتك في السيرفر.',
    },
  },

  en: {
    ticket: {
      title: '🎫 Order ticket {orderNumber}',
      orderNumber: 'Order number',
      service: 'Service',
      services: 'Services',
      serviceFallback: 'Service',
      serviceCount: 'Number of services',
      totalUnits: 'Total items',
      orderStatus: 'Order status',
      paymentStatus: 'Payment status',
      customerNote: 'Customer notes',
      orderDetails: 'Order details',
      itemDetails: 'Details: {title}',
      adminPanel: 'Admin panel',
      truncated: 'Remaining details in the admin panel: {url}',
      welcome:
        "Welcome <@{memberId}>! We've received your order — this is your private ticket, and our team will get back to you here.",
      closeButton: 'Close ticket',
      andMore: '{title} and more',
      topicSingle: 'Order {orderNumber} — {title}',
      topicCart: 'Order {orderNumber} — {label} ({count} services)',
    },
    payment: {
      confirmed:
        '✅ Payment confirmed for order **{orderNumber}** via Stripe — our team will start working on your order.',
    },
    status: {
      quote_requested: 'Awaiting quote',
      pending_payment: 'Awaiting payment',
      paid: 'Paid',
      in_progress: 'In progress',
      delivered: 'Delivered',
      completed: 'Completed',
      cancelled: 'Cancelled',
      refunded: 'Refunded',
      payment_failed: 'Payment failed',
      abandoned: 'Closed for inactivity — reopenable',
    },
    pay: {
      not_required: 'Not required',
      pending: 'Awaiting payment',
      paid: 'Paid ✅',
      failed: 'Payment failed',
      cancelled: 'Cancelled',
      refunded: 'Refunded',
    },
    inactivity: {
      reminder1:
        "Hi <@{memberId}>! We're still ready to help with your order **{orderNumber}** — send us the details here whenever you're ready.",
      reminder2:
        '<@{memberId}> your order **{orderNumber}** is still saved with us — reply whenever you can to keep it open.',
      closed:
        'Your order **{orderNumber}** was temporarily closed due to no reply — everything is saved, and you can reopen it any time from your order page: {url}',
      closedDm:
        'Your ticket for order **{orderNumber}** was temporarily closed due to no reply. Your order is saved — you can reopen it from your order page: {url}',
      reopened:
        "Welcome back <@{memberId}>! We've reopened your order **{orderNumber}** — let's pick up where we left off.",
    },
    cancel: {
      closed:
        "Your order **{orderNumber}** was cancelled, so this ticket has been closed — if you need anything else, we're happy to help through a new ticket in the server.",
    },
    inquiry: {
      answerDm:
        "Hi! Here's the LIGHT STORE team's answer to your question:\n\n> {question}\n\n{answer}\n\nIf you have another question, we're happy to help in the server.",
    },
  },
};

// Anything that is not exactly 'en' renders Arabic — including undefined,
// null and future unexpected values. 'ar' is the store's source of truth.
export const resolveLocale = (locale) => (locale === 'en' ? 'en' : 'ar');

// dt('en', 'ticket.title', { orderNumber: 'LS-1' }) → the localized string
// with every {name} placeholder substituted. Missing locale or missing key
// falls back to Arabic; a key absent from BOTH tables returns '' so a typo
// degrades to an empty string instead of crashing a Discord send. Params
// that are undefined leave their placeholder intact (visible in review
// rather than silently blank).
export function dt(locale, key, params = {}) {
  const [group, name] = String(key).split('.');
  const template =
    STRINGS[resolveLocale(locale)]?.[group]?.[name] ?? STRINGS.ar?.[group]?.[name] ?? '';
  return template.replace(/\{(\w+)\}/g, (match, p) =>
    params[p] === undefined ? match : String(params[p])
  );
}

// Customer-visible status labels, falling back to the raw enum value for a
// status the table does not know (mirrors the old `STATUS_AR[s] || s`).
export const statusLabel = (locale, status) => dt(locale, `status.${status}`) || status;
export const payLabel = (locale, paymentStatus) =>
  dt(locale, `pay.${paymentStatus}`) || paymentStatus;
