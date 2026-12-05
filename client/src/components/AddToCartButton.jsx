import { useTranslation } from 'react-i18next';
import { useCart } from '../context/CartContext';
import { useToast } from './ToastProvider';

/* Adds a payable service to the cart.

   Deliberately a separate component from OrderButton rather than a variant of
   it: OrderButton's whole job is the login gate and the jump to the order
   form, and the cart needs neither (a visitor may build a cart; only checkout
   requires a login). Mixing the two would make one of the app's simplest
   components one of its most conditional.

   Only rendered for payable services — the cart charges a single Stripe
   session, so quote/starts_from services keep their own single-order path. */
export default function AddToCartButton({
  service,
  quantity = 1,
  className = 'btn-outline w-full',
  // compact: icon-only square for tight card layouts — same behavior,
  // the label moves into aria-label/title
  compact = false,
}) {
  const { t } = useTranslation('common');
  // Refusal/trim reasons come back from lib/cart.js as stable codes; their
  // customer-facing wording lives in the cart namespace
  const { t: tCart } = useTranslation('cart');
  const cart = useCart();
  const toast = useToast();

  const serviceId = String(service._id);
  const inCart = cart.has(serviceId);

  const handleAdd = () => {
    // Captured BEFORE the add, so undo restores the exact previous state
    // rather than guessing (0 = the line did not exist)
    const before = cart.items.find((i) => i.serviceId === serviceId)?.quantity || 0;

    const { added, reasonCode, reasonParams } = cart.add(service, quantity);
    const notice = reasonCode ? tCart(`reasons.${reasonCode}`, reasonParams) : '';
    if (!added) {
      toast.error(notice || t('cartActions.addFailed'));
      return;
    }
    // A trim reason ("only the available quantity was added") still matters on
    // success — say it rather than implying they got what they asked for
    toast.success(notice || t('cartActions.added', { title: service.title }), {
      undo: () => (before > 0 ? cart.setQuantity(serviceId, before) : cart.remove(serviceId)),
    });
  };

  const label = inCart ? t('cartActions.addMore') : t('cartActions.add');

  if (compact) {
    return (
      <button
        type="button"
        onClick={handleAdd}
        className={className}
        aria-label={label}
        title={label}
      >
        🛒
      </button>
    );
  }

  return (
    <button type="button" onClick={handleAdd} className={className}>
      🛒 {label}
    </button>
  );
}
