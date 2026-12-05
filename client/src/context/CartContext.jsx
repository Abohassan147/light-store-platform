import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  CART_STORAGE_KEY,
  readCart,
  writeCart,
  addItem,
  setItemQuantity,
  removeItem,
  totalUnits,
} from '../lib/cart';

/* The cart lives in the browser: digital services have no stock and nothing to
   reserve, so a server-side Cart collection would add a model, CRUD routes, a
   limiter and a fresh abuse surface for no gain.

   The money invariant is unaffected — every figure the customer sees at
   checkout comes from POST /api/cart/preview. What is stored here (title,
   image, priceAmount) is a CACHE so the cart renders instantly on load.

   All the parse/validate/merge/clamp logic is in lib/cart.js so it can be
   tested without React. */

const CartContext = createContext(null);

const storage = () => (typeof window === 'undefined' ? null : window.localStorage);

export function CartProvider({ children }) {
  const [items, setItems] = useState(() => readCart(storage()));
  // The reason the last add() was refused or trimmed, for the caller to toast
  const [lastNotice, setLastNotice] = useState('');

  // Persist on every change; readCart already pruned whatever was stored
  useEffect(() => {
    writeCart(storage(), items);
  }, [items]);

  // Two tabs, one cart: adopt whatever the other tab wrote.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== CART_STORAGE_KEY) return;
      setItems(readCart(storage()));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const add = useCallback((service, quantity = 1) => {
    let outcome = { added: false, reasonCode: '', reasonParams: undefined, reason: '' };
    setItems((current) => {
      const result = addItem(current, service, quantity);
      outcome = {
        added: result.added,
        reasonCode: result.reasonCode || '',
        reasonParams: result.reasonParams,
        reason: result.reason,
      };
      return result.items;
    });
    setLastNotice(outcome.reason);
    return outcome;
  }, []);

  const setQuantity = useCallback((serviceId, quantity) => {
    setItems((current) => setItemQuantity(current, serviceId, quantity));
  }, []);

  const remove = useCallback((serviceId) => {
    setItems((current) => removeItem(current, serviceId));
  }, []);

  // Called on a SUCCESSFUL order, before the Stripe redirect: if we cleared
  // after the redirect instead, a customer who closes the tab mid-payment
  // would keep a stale cart pointing at an order that already exists. An
  // abandoned payment is recoverable from /account/orders/:id.
  const clear = useCallback(() => setItems([]), []);

  const has = useCallback((serviceId) => items.some((i) => i.serviceId === serviceId), [items]);

  const value = useMemo(
    () => ({
      items,
      count: items.length,
      totalUnits: totalUnits(items),
      lastNotice,
      add,
      setQuantity,
      remove,
      clear,
      has,
    }),
    [items, lastNotice, add, setQuantity, remove, clear, has]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

// Never throws outside a provider — an empty read-only cart is a safe default
// (same discipline as useToast's NOOP fallback).
const EMPTY_CART = {
  items: [],
  count: 0,
  totalUnits: 0,
  lastNotice: '',
  add: () => ({ added: false, reasonCode: '', reason: '' }),
  setQuantity: () => {},
  remove: () => {},
  clear: () => {},
  has: () => false,
};

export const useCart = () => useContext(CartContext) || EMPTY_CART;
