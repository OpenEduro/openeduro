import { coursePrice } from '@openeduro/courses';
import {
  CouponError,
  COUPON_SCHEMA,
  createCoupon,
  offersFor,
  offersOf,
  pendingUses,
  quoteCoupon,
  redeemCoupon,
  returnCouponUse,
  setOffers,
  type CouponBuyer,
  type CouponDetail,
  type CouponErrorCode,
  type CouponQuote,
  type NewCouponInput,
} from '@openeduro/coupons';
import {
  abandonCheckout,
  startCheckout,
  type Buyer,
  type PaymentDeps,
  type SaleItem,
  type StartedCheckout,
} from '@openeduro/payments';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { productSale } from '@openeduro/products';
import type { BillingInput } from '@openeduro/invoicing';
import { saleItems, type CatalogKind, type CatalogRef } from './catalog';
import { saveCheckoutBilling } from './checkout-billing';

/**
 * The cart changed since the buyer saw it (an item is no longer for sale, or an offer lost its item): the checkout shows
 * the cart again.
 */
export class CartChangedError extends Error {
  constructor() {
    super('The cart changed');
    this.name = 'CartChangedError';
  }
}

/** An offer "Dodaj do koszyka teraz" (D5) as the checkout shows it under the summary. */
export interface CartOfferLine {
  /** The cart's item the offer belongs to. */
  main: CatalogRef;
  kind: CatalogKind;
  id: string;
  title: string;
  /** Its price now, shown struck through. */
  price: number;
  /** What it costs in this order. */
  amount: number;
  currency: string;
  description: string | null;
  /** The buyer added it ("✓ Dodano"). */
  taken: boolean;
}

export interface CartRequest {
  /** What the browser's cart holds (ADR 0032). */
  refs: readonly CatalogRef[];
  /** The offers the buyer added: kinds and ids only, the price comes from the server. */
  offers?: readonly CatalogRef[];
  /** The code typed in "Kod rabatowy". */
  couponCode?: string | null;
}

/** A cart as the platform sells it now (ADR 0032, 0034). */
export interface CartSale {
  /** Its items, then the offers taken, each with what the coupon takes off (`discount`): what payments is given. */
  items: SaleItem[];
  /** What the browser kept that is no longer for sale, or offers whose item left the cart. */
  unavailable: CatalogRef[];
  /** At most two offers of the cart's items, taken or not. */
  offers: CartOfferLine[];
  coupon: { code: string; discount: number } | null;
  /** Why the typed code gives nothing (`coupons.errors.<code>`); null without a code or when it works. */
  couponError: CouponErrorCode | null;
  currency: string | null;
  /** Before the coupon. */
  subtotal: number;
  discount: number;
  total: number;
  /** The installments the cart may be paid in (every item paid for has them: the fewest); null for at once only. */
  installments: number | null;
}

/** At most this many offers under a cart's summary (PLAN 3). */
const CART_OFFERS_MAX = 2;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refKey = (kind: string, id: string) => `${kind}:${id}`;
const catalogKind = (kind: string): CatalogKind => (kind === 'product' ? 'product' : 'course');

/**
 * The offers of the cart's items that can be sold now: the offered item is for sale, in the cart's currency, and the
 * offer is below its price; each item once (the first offer of it), at most two.
 */
async function cartOffers(
  context: TenantContext,
  items: readonly SaleItem[],
  isWanted: (offer: CatalogRef) => boolean,
): Promise<Omit<CartOfferLine, 'taken'>[]> {
  const currency = items[0]?.currency;
  // Only an item paid for brings offers: a free one riding along at 0 does not unlock lower prices.
  const offers = await offersFor(
    context,
    items
      .filter((item) => item.amount > 0)
      .map((item) => ({ kind: catalogKind(item.kind), refId: item.refId })),
  );
  const lines: Omit<CartOfferLine, 'taken'>[] = [];
  type Pair = { main: { kind: string; refId: string }; kind: string; refId: string };
  const areMutual = (a: Pair, b: Pair) =>
    refKey(a.main.kind, a.main.refId) === refKey(b.kind, b.refId) &&
    refKey(b.main.kind, b.main.refId) === refKey(a.kind, a.refId);
  const rank = (offer: Pair) =>
    (isWanted({ kind: catalogKind(offer.kind), id: offer.refId }) ? 0 : 2) +
    (offers.some((other) => areMutual(offer, other)) ? 1 : 0);
  // The offers taken first; then one whose item does not offer its main item back, as it never conflicts.
  offers.sort((a, b) => rank(a) - rank(b));
  // One read after another: they share the transaction's connection.
  for (const offer of offers) {
    if (lines.length >= CART_OFFERS_MAX) break;
    if (lines.some((line) => line.kind === offer.kind && line.id === offer.refId)) continue;
    // Two items that offer each other: taking one offer ends the other, or neither would be bought at its full price.
    const ended = lines.some(
      (line) =>
        isWanted(line) &&
        areMutual({ ...line, refId: line.id, main: { ...line.main, refId: line.main.id } }, offer),
    );
    if (ended) continue;
    const [sold] = (await saleItems(context, [{ kind: offer.kind, id: offer.refId }])).items;
    if (!sold || sold.currency !== currency || offer.currency !== currency) continue;
    if (offer.amount >= sold.amount) continue;
    lines.push({
      main: { kind: offer.main.kind, id: offer.main.refId },
      kind: offer.kind,
      id: offer.refId,
      title: sold.title,
      price: sold.amount,
      amount: offer.amount,
      currency: sold.currency,
      description: offer.description,
    });
  }
  return lines;
}

/** The fewest installments every item paid for allows, or null when one has none (ADR 0032). */
function allowedInstallments(items: readonly SaleItem[]): number | null {
  const paid = items.filter((item) => item.amount - (item.discount ?? 0) > 0);
  if (paid.length === 0 || paid.some((item) => item.installments === null)) return null;
  return Math.min(...paid.map((item) => item.installments ?? 0));
}

/** The cart's lines as the coupon sees them: their price now. */
const linesOf = (items: readonly SaleItem[]) =>
  items.map(({ kind, refId, amount, currency }) => ({ kind, refId, amount, currency }));

/** The cart's items and offers at today's prices, before any coupon. */
async function pricedCart(context: TenantContext, request: CartRequest) {
  const cart = await saleItems(context, request.refs);
  const wanted = request.offers ?? [];
  const isWanted = (offer: CatalogRef) =>
    wanted.some((ref) => ref.kind === offer.kind && ref.id === offer.id);
  const available = await cartOffers(context, cart.items, isWanted);
  const taken = available.filter(isWanted);
  // An offer the cart cannot take now (its item left the cart, it ended): the buyer sees the cart again.
  const lost = wanted.filter(
    (ref) => !taken.some((offer) => offer.kind === ref.kind && offer.id === ref.id),
  );
  const takenKeys = new Set(taken.map((offer) => refKey(offer.kind, offer.id)));
  const items: SaleItem[] = [
    // A taken offer replaces the same item at its full price.
    ...cart.items.filter((item) => !takenKeys.has(refKey(item.kind, item.refId))),
  ];
  for (const offer of taken) {
    const [sold] = (await saleItems(context, [{ kind: offer.kind, id: offer.id }])).items;
    if (sold) items.push({ ...sold, amount: offer.amount });
  }
  return {
    items,
    unavailable: [...cart.unavailable, ...lost.map(({ kind, id }) => ({ kind, id }))],
    offers: available.map((offer) => ({
      ...offer,
      taken: takenKeys.has(refKey(offer.kind, offer.id)),
    })),
  };
}

/** The coupon's quote, or why it gives nothing. */
async function couponOf(
  context: TenantContext,
  code: string | null | undefined,
  items: readonly SaleItem[],
  buyer: CouponBuyer | null | undefined,
  now: Date,
): Promise<{ quote: CouponQuote | null; error: CouponErrorCode | null }> {
  if (!code?.trim() || items.length === 0) return { quote: null, error: null };
  try {
    return {
      quote: await quoteCoupon(context, { code, lines: linesOf(items), buyer, now }),
      error: null,
    };
  } catch (error) {
    if (error instanceof CouponError) return { quote: null, error: error.code };
    throw error;
  }
}

/**
 * The checkout's summary (mockup Checkout, ADR 0034): the cart at today's prices with the offers it can take and the
 * coupon's discount on each item. Every price comes from the server; the browser only names items, offers and a code.
 * The buyer is not asked here: the coupon's email list and a person's uses are checked when the checkout starts (D2),
 * so the summary never tells whether an email is on a list or used a code. Nothing is taken: `startCartCheckout` does.
 */
export async function cartSale(
  context: TenantContext,
  request: CartRequest & { now?: Date },
): Promise<CartSale> {
  return saleFor(context, request);
}

/** The cart's sale, the coupon checked against the buyer when one is given. */
async function saleFor(
  context: TenantContext,
  request: CartRequest & { buyer?: CouponBuyer | null; now?: Date },
): Promise<CartSale> {
  return withCoupon(context, await pricedCart(context, request), request);
}

/** What is sold, priced: its items before any coupon, and what the cart lost or offers. */
export type PricedSale = Pick<CartSale, 'unavailable' | 'offers'> & { items: SaleItem[] };

/** The priced items with what the coupon takes off each. */
export async function withCoupon(
  context: TenantContext,
  priced: PricedSale,
  request: { couponCode?: string | null; buyer?: CouponBuyer | null; now?: Date },
): Promise<CartSale> {
  const now = request.now ?? new Date();
  const { quote, error } = await couponOf(
    context,
    request.couponCode,
    priced.items,
    request.buyer,
    now,
  );
  const items = priced.items.map((item, index) => ({
    ...item,
    discount: quote?.discounts[index] ?? 0,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.amount, 0);
  const discount = quote?.discount ?? 0;
  return {
    items,
    unavailable: priced.unavailable,
    offers: priced.offers,
    coupon: quote ? { code: quote.code, discount } : null,
    couponError: error,
    currency: items[0]?.currency ?? null,
    subtotal,
    discount,
    total: subtotal - discount,
    installments: allowedInstallments(items),
  };
}

/** Who pays, how, and what goes with the order. */
export interface PayInput {
  /** The code typed in "Kod rabatowy". */
  couponCode?: string | null;
  buyer: Buyer;
  installments: number;
  returnUrl: string;
  /** The buyer's billing data, kept with the order (ADR 0033): `person-only` refuses the order with it. */
  billing?: BillingInput | null;
  now?: Date;
}

export type CartCheckoutInput = CartRequest & PayInput;

/** What starting a payment gives: Stripe's part and the sale as it was priced. */
export type StartedSale = StartedCheckout & { sale: CartSale };

/**
 * Gives up the buyer's earlier orders with the code that nobody paid (ADR 0048): otherwise anyone who knows a code and
 * an email could keep that person from using it for a day. A payment on its way keeps its use. Gives what closes the
 * orders' sessions at Stripe, for when nothing can refuse the new order any more.
 */
async function giveUpUnpaid(
  context: TenantContext,
  deps: PaymentDeps,
  request: { code: string; buyer: Buyer; now: Date },
): Promise<(() => Promise<boolean>)[]> {
  const closings: (() => Promise<boolean>)[] = [];
  for (const orderId of await pendingUses(context, request)) {
    const given = await abandonCheckout(context, deps, orderId);
    if (!given) continue;
    await returnCouponUse(context, orderId);
    closings.push(given.close);
  }
  return closings;
}

/**
 * "Dalej" on mockup Checkout (ADR 0030, 0032, 0034): the cart is priced again here, the coupon checked against the
 * buyer, and payments start the order with the discounted items (a cart discounted to nothing is paid at once, D3);
 * then the coupon's use is taken under its lock.
 * The buyer's earlier unpaid orders with the code are given up first, and their sessions closed at Stripe last, once
 * the billing data is kept too. Run it in one transaction: a refused coupon rolls the order back.
 * Throws `CartChangedError` when the cart changed, `CouponError` when the code gives nothing, and payments' errors.
 */
export async function startCartCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  input: CartCheckoutInput,
): Promise<StartedSale> {
  return startSale(context, deps, events, (now) => saleFor(context, { ...input, now }), input);
}

/**
 * Starts paying for what `price` prices, a cart or a meeting (ADR 0058): see `startCartCheckout`. `keep` ties the new
 * order to what it pays for, and `closings` are orders the caller gave up, closed at Stripe with the others.
 */
export async function startSale(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  price: (now: Date) => Promise<CartSale>,
  input: PayInput,
  {
    keep,
    closings: given = [],
  }: { keep?: (orderId: string) => Promise<void>; closings?: (() => Promise<boolean>)[] } = {},
): Promise<StartedSale> {
  const now = input.now ?? new Date();
  let sale = await price(now);
  if (sale.unavailable.length > 0) throw new CartChangedError();
  const closings = input.couponCode
    ? await giveUpUnpaid(context, deps, { code: input.couponCode, buyer: input.buyer, now })
    : [];
  if (closings.length > 0) sale = await price(now);
  if (sale.couponError) throw new CouponError(sale.couponError);
  const started = await startCheckout(
    context,
    deps,
    {
      items: sale.items,
      buyer: input.buyer,
      installments: input.installments,
      returnUrl: input.returnUrl,
      couponCode: sale.coupon?.code ?? null,
    },
    events,
  );
  if (sale.coupon) {
    const redeemed = await redeemCoupon(context, {
      code: sale.coupon.code,
      lines: linesOf(sale.items),
      buyer: input.buyer,
      orderId: started.orderId,
      now,
    });
    // The coupon cannot change but for its end, which refuses it: the same cart has the same discounts.
    if (
      redeemed.discounts.length !== sale.items.length ||
      redeemed.discounts.some((part, index) => part !== sale.items[index]?.discount)
    ) {
      throw new CouponError('not-applicable');
    }
  }
  if (input.billing) await saveCheckoutBilling(context, started.orderId, input.billing);
  await keep?.(started.orderId);
  for (const close of closings) {
    // Paid meanwhile: its use stands, and everything here rolls back.
    if (!(await close())) throw new CouponError('used-by-you');
  }
  for (const close of given) {
    if (!(await close())) throw new CartChangedError();
  }
  return { ...started, sale };
}

/** An offer as the editor of a course or product lists it ("Oferty w koszyku"). */
export interface OfferEditorRow {
  kind: CatalogKind;
  id: string;
  /** Null when the item is gone. */
  title: string | null;
  /** Its price now; null when it is not for sale (it is not offered then). */
  price: number | null;
  amount: number;
  currency: string;
  description: string | null;
  forSale: boolean;
}

/** The item's title whatever its state, or null when the platform no longer has it. */
async function titleOf(context: TenantContext, ref: CatalogRef): Promise<string | null> {
  const sale =
    ref.kind === 'course' ? await coursePrice(context, ref.id) : await productSale(context, ref.id);
  return sale?.title ?? null;
}

/** The offers of a course or product for its editor, each with the offered item's title and price now. */
export async function offerEditor(
  context: TenantContext,
  main: CatalogRef,
): Promise<OfferEditorRow[]> {
  const offers = await offersOf(context, { kind: main.kind, refId: main.id });
  const rows: OfferEditorRow[] = [];
  for (const offer of offers) {
    const ref = { kind: offer.kind, id: offer.refId };
    const [sold] = (await saleItems(context, [ref])).items;
    rows.push({
      kind: offer.kind,
      id: offer.refId,
      title: sold?.title ?? (await titleOf(context, ref)),
      price: sold?.amount ?? null,
      amount: offer.amount,
      currency: offer.currency,
      description: offer.description,
      forSale: Boolean(sold),
    });
  }
  return rows;
}

/** An offer as the editor saves it: the offered item and its price in this offer. */
export interface OfferEditorInput {
  kind: CatalogKind;
  id: string;
  amount: number;
  description?: string | null;
}

/**
 * Saves the offers of a course or product (D5): at most two other items of the platform, each for sale now and
 * offered below its price, in its currency. `CouponError('invalid-offer')` otherwise.
 */
export async function saveOffers(
  context: TenantContext,
  main: CatalogRef,
  offers: readonly OfferEditorInput[],
): Promise<OfferEditorRow[]> {
  if (!UUID.test(main.id) || (await titleOf(context, main)) === null) {
    throw new CouponError('invalid-offer');
  }
  const priced = [];
  for (const offer of offers) {
    const [sold] = (await saleItems(context, [{ kind: offer.kind, id: offer.id }])).items;
    if (!sold || !(offer.amount < sold.amount)) throw new CouponError('invalid-offer');
    priced.push({
      kind: offer.kind,
      refId: offer.id,
      amount: offer.amount,
      currency: sold.currency,
      description: offer.description ?? null,
    });
  }
  await setOffers(context, { kind: main.kind, refId: main.id }, priced);
  return offerEditor(context, main);
}

/**
 * "Utwórz kupon" (mockup Coupons, D2): the coupon, once each chosen course and product is the platform's (read through
 * the courses' and products' public functions); `CouponError('unknown-item')` otherwise. The screen calls this, not
 * `createCoupon`.
 */
export async function createCouponForPlatform(
  context: TenantContext,
  input: NewCouponInput,
  now: Date = new Date(),
): Promise<CouponDetail> {
  const { items } = COUPON_SCHEMA.parse(input);
  // One read after another: they share the transaction's connection.
  for (const item of items) {
    if ((await titleOf(context, { kind: item.kind, id: item.refId })) === null) {
      throw new CouponError('unknown-item');
    }
  }
  return createCoupon(context, input, now);
}
