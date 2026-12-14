import type { InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { CouponOffer } from './entity';
import { CouponError } from './errors';
import type { Currency, ItemKind } from './rules';
import { MAIN_ITEM_SCHEMA, OFFERS_SCHEMA, type OfferInput } from './schemas';

export interface ItemRef {
  kind: ItemKind;
  refId: string;
}

/** An offer "Dodaj do koszyka teraz" (D5): `kind`/`refId` at `amount`, in a cart that holds `main`. */
export interface CartOffer {
  main: ItemRef;
  kind: ItemKind;
  refId: string;
  amount: number;
  currency: Currency;
  description: string | null;
}

const kindOf = (value: string): ItemKind => (value === 'product' ? 'product' : 'course');

const offerOf = (row: InferEntity<typeof CouponOffer>): CartOffer => ({
  main: { kind: kindOf(row.mainKind), refId: row.mainRefId },
  kind: kindOf(row.kind),
  refId: row.refId,
  amount: row.amount,
  currency: row.currency === 'EUR' ? 'EUR' : 'PLN',
  description: row.description ?? null,
});

/**
 * Sets the offers of a course or product (the editor's "Oferty w koszyku", D5): at most two, each another item once,
 * replacing the earlier ones. `@openeduro/app` checks first that the items are for sale and the prices lower.
 */
export async function setOffers(
  context: TenantContext,
  main: ItemRef,
  offers: readonly OfferInput[],
): Promise<CartOffer[]> {
  const parent = MAIN_ITEM_SCHEMA.parse(main);
  const parsed = OFFERS_SCHEMA.parse(offers);
  const keys = new Set(parsed.map(({ kind, refId }) => `${kind}:${refId}`));
  if (keys.size !== parsed.length || keys.has(`${parent.kind}:${parent.refId}`)) {
    throw new CouponError('invalid-offer');
  }
  const { em, tenantId } = context;
  await em.nativeDelete(CouponOffer, { mainKind: parent.kind, mainRefId: parent.refId });
  const rows = parsed.map((offer, position) =>
    em.create(CouponOffer, {
      tenantId,
      mainKind: parent.kind,
      mainRefId: parent.refId,
      ...offer,
      position,
    }),
  );
  await em.flush();
  return rows.map(offerOf);
}

/** The offers of a course or product, in their order. */
export async function offersOf(context: TenantContext, main: ItemRef): Promise<CartOffer[]> {
  return offersFor(context, [main]);
}

/** The offers of a cart's items, by the cart's order and then their own; read in one query. */
export async function offersFor(
  { em }: TenantContext,
  mains: readonly ItemRef[],
): Promise<CartOffer[]> {
  const valid = mains.filter((main) => MAIN_ITEM_SCHEMA.safeParse(main).success);
  if (valid.length === 0) return [];
  const rows = await em.find(
    CouponOffer,
    { $or: valid.map(({ kind, refId }) => ({ mainKind: kind, mainRefId: refId })) },
    { orderBy: { position: 'asc' } },
  );
  const rank = (row: InferEntity<typeof CouponOffer>) =>
    valid.findIndex((main) => main.kind === row.mainKind && main.refId === row.mainRefId);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.position - b.position).map(offerOf);
}

/** Every offer of the platform, for the data export. */
export async function allOffers({ em }: TenantContext): Promise<CartOffer[]> {
  const rows = await em.find(
    CouponOffer,
    {},
    { orderBy: { mainKind: 'asc', mainRefId: 'asc', position: 'asc' } },
  );
  return rows.map(offerOf);
}
