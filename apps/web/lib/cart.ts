// Browser-safe: the cart page reads and writes this in localStorage on the platform's address (ADR 0032). It keeps
// kinds and ids only: prices, titles and availability always come from the server.

import { isCouponCode, normalizeCode } from '@openeduro/coupons/rules';

export const CART_KINDS = ['course', 'product'] as const;
export type CartKind = (typeof CART_KINDS)[number];

export interface CartRef {
  kind: CartKind;
  id: string;
}

/** At most this many items in a cart (the same limit as the payments module's). */
export const CART_MAX = 20;

const STORAGE_KEY = 'openeduro.cart.v1';
const CODE_KEY = 'openeduro.cart-code.v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A course's or product's address, as their modules give them. */
const ADDRESS = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ADDRESS_MAX = 100;

const isKind = (value: unknown): value is CartKind => CART_KINDS.some((kind) => kind === value);
const sameRef = (a: CartRef, b: CartRef) => a.kind === b.kind && a.id === b.id;

export function addToCart(cart: readonly CartRef[], ref: CartRef): CartRef[] {
  if (cart.some((item) => sameRef(item, ref)) || cart.length >= CART_MAX) return [...cart];
  return [...cart, { kind: ref.kind, id: ref.id }];
}

export function removeFromCart(cart: readonly CartRef[], ref: CartRef): CartRef[] {
  return cart.filter((item) => !sameRef(item, ref));
}

interface CartStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The saved cart; anything else in the saved value (a price, an unknown kind, broken data) is dropped. */
export function readCart(storage: CartStorage): CartRef[] {
  let saved: unknown;
  try {
    saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  return saved.reduce<CartRef[]>((cart, entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return cart;
    const { kind, id } = entry as { kind?: unknown; id?: unknown };
    return isKind(kind) && typeof id === 'string' && UUID.test(id)
      ? addToCart(cart, { kind, id })
      : cart;
  }, []);
}

export function writeCart(storage: CartStorage, cart: readonly CartRef[]): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(cart.map(({ kind, id }) => ({ kind, id }))));
}

/** What `?coupon=<code>` asks to put in "Kod rabatowy" (ADR 0053), or null for anything that is no code. */
export function parseCoupon(value: string | null): string | null {
  const code = normalizeCode(value ?? '');
  return isCouponCode(code) ? code : null;
}

/** The cart with a code, and with an item to add when the code is for one. */
export function checkoutHref({
  coupon,
  add,
}: {
  coupon: string;
  add?: { kind: CartKind; slug: string };
}): string {
  const item = add ? `add=${add.kind}:${add.slug}&` : '';
  return `/checkout?${item}coupon=${encodeURIComponent(coupon)}`;
}

/** The code a link brought to an empty cart: it waits here for the first item. */
export function readWaitingCode(storage: CartStorage): string | null {
  return parseCoupon(storage.getItem(CODE_KEY));
}

export function writeWaitingCode(storage: CartStorage, code: string | null): void {
  storage.setItem(CODE_KEY, code ?? '');
}

/** What `?add=<kind>:<address>` asks to put in the cart ("Kup" links), or null for anything else. */
export function parseAdd(value: string | null): { kind: CartKind; address: string } | null {
  const [kind, address, ...rest] = (value ?? '').split(':');
  if (rest.length > 0 || !isKind(kind) || !address || address.length > ADDRESS_MAX) return null;
  return ADDRESS.test(address) ? { kind, address } : null;
}
