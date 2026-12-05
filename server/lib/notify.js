// Optional Discord webhook notification to admins on new orders.
// Fire-and-forget: never blocks or fails the request.
export function notifyNewOrder(order, serviceTitle, username) {
  const url = process.env.DISCORD_ADMIN_WEBHOOK_URL;
  if (!url) return;

  const content = [
    `🛎️ **طلب جديد: ${order.orderNumber}**`,
    `الخدمة: ${serviceTitle}`,
    `العميل: ${username || 'غير معروف'}`,
    `الحالة: ${order.status}${order.amount ? ` — المبلغ: ${order.amount} ${order.currency}` : ''}`,
  ].join('\n');

  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  }).catch((err) => console.error('Discord notify failed:', err.message));
}
