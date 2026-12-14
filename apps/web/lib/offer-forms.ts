// Browser-safe: the editors of courses and products import this file. "Oferty w koszyku" (PLAN 3, ADR 0034 D5): up to
// two other items at a lower price in a cart holding this one. `@openeduro/app` checks everything again (saveOffers).
import { OFFERS_MAX, type ItemKind } from '@openeduro/coupons/rules';
import { errorNamed } from './course-forms';
import { parseMoney } from './price-forms';

export { OFFERS_MAX };

/** A course or product of the platform that may be offered: for sale now at `price`. */
export interface OfferCandidate {
  kind: ItemKind;
  id: string;
  title: string;
  price: number;
  currency: string;
}

/** A row of the editor: the item as `<kind>:<id>` (empty until chosen), its price in the offer, a line under it. */
export interface OfferRowValues {
  item: string;
  amount: string;
  description: string;
}

export type OfferField = 'item' | 'amount' | 'description';
export type OfferErrorKey =
  'required' | 'price' | 'valueMin' | 'notCheaper' | 'duplicate' | 'maxLength';
export type OfferRowErrors = Partial<
  Record<OfferField, { key: OfferErrorKey; values?: Record<string, number> }>
>;

const DESCRIPTION_MAX = 200;
const AMOUNT_MAX = 2_147_483_647;
const MINOR_PER_MAJOR = 100;

export const offerKey = (kind: string, id: string): string => `${kind}:${id}`;

function parseItem(item: string): { kind: ItemKind; id: string } | null {
  const [kind, id] = item.split(':');
  return (kind === 'course' || kind === 'product') && id ? { kind, id } : null;
}

/** Each row's errors, in the rows' order. */
export function offerErrors(
  rows: readonly OfferRowValues[],
  candidates: readonly OfferCandidate[],
): OfferRowErrors[] {
  return rows.map((row, index) => {
    const errors: OfferRowErrors = {};
    if (row.item === '') errors.item = { key: 'required' };
    else if (rows.slice(0, index).some((other) => other.item === row.item)) {
      errors.item = { key: 'duplicate' };
    }
    const text = row.amount.trim();
    const amount = parseMoney(text);
    const offered = candidates.find(
      (candidate) => offerKey(candidate.kind, candidate.id) === row.item,
    );
    if (text === '') errors.amount = { key: 'required' };
    else if (amount === null || amount > AMOUNT_MAX) errors.amount = { key: 'price' };
    else if (amount === 0) errors.amount = { key: 'valueMin' };
    else if (offered && amount >= offered.price) errors.amount = { key: 'notCheaper' };
    if (row.description.trim().length > DESCRIPTION_MAX) {
      errors.description = { key: 'maxLength', values: { max: DESCRIPTION_MAX } };
    }
    return errors;
  });
}

/** What `saveOffers` gets. */
export function offersPayload(
  rows: readonly OfferRowValues[],
): { kind: ItemKind; id: string; amount: number; description: string | null }[] {
  return rows.flatMap((row) => {
    const item = parseItem(row.item);
    const amount = parseMoney(row.amount.trim());
    if (!item || amount === null) return [];
    return [{ ...item, amount, description: row.description.trim() || null }];
  });
}

const moneyText = (minor: number) =>
  minor % MINOR_PER_MAJOR === 0
    ? String(minor / MINOR_PER_MAJOR)
    : (minor / MINOR_PER_MAJOR).toFixed(2);

/** The saved offers as the editor's rows. */
export function offerRows(
  offers: readonly { kind: string; id: string; amount: number; description: string | null }[],
): OfferRowValues[] {
  return offers.map((offer) => ({
    item: offerKey(offer.kind, offer.id),
    amount: moneyText(offer.amount),
    description: offer.description ?? '',
  }));
}

/** The refusal of a save: the coupons module's `invalid-offer`, or anything else. */
export function offerFailure(error: unknown): 'invalid-offer' | 'unexpected' {
  return errorNamed(error, 'CouponError')?.code === 'invalid-offer'
    ? 'invalid-offer'
    : 'unexpected';
}
