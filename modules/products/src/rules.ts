// Rules of the product screens (mockups ProductList, ProductEditor, ProductBuyers; PLAN 3). Browsers load this file
// through `@openeduro/products/rules` for inline validation, so it stays free of server-only imports.
import { COURSE_SLUG, COURSE_SLUG_MAX_LENGTH } from '@openeduro/courses/rules';

/**
 * What a product sells: downloadable files, courses and products together, or 1:1 meetings to book (ADR 0058).
 * Subscriptions come later.
 */
export const PRODUCT_KINDS = ['file', 'bundle', 'meetings'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

/** A draft is seen only in the panel; an active product sells within its sale window; a retired one sells no more. */
export const PRODUCT_STATUSES = ['draft', 'active', 'retired'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PRODUCT_TITLE_MIN_LENGTH = 3;
export const PRODUCT_TITLE_MAX_LENGTH = 120;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 500;
/** The long description's HTML (ADR 0035), after the rich text allowlist. */
export const PRODUCT_LONG_DESCRIPTION_MAX_LENGTH = 20_000;

/** A product's address has the format of a course's; it is unique among the platform's products. */
export const PRODUCT_SLUG = COURSE_SLUG;
export const PRODUCT_SLUG_MAX_LENGTH = COURSE_SLUG_MAX_LENGTH;

/** Amounts are kept in minor units with their currency (invariant 8). */
export const PRODUCT_CURRENCIES = ['PLN', 'EUR'] as const;
export type ProductCurrency = (typeof PRODUCT_CURRENCIES)[number];

/** The largest price the integer column holds, in minor units; the app sets no other bound (0 is free). */
export const PRODUCT_PRICE_MAX = 2_147_483_647;
/** A paid product may be paid in 2 to 12 monthly installments. */
export const PRODUCT_INSTALLMENTS_MIN = 2;
export const PRODUCT_INSTALLMENTS_MAX = 12;

/** Most files of one product, and the longest name a file is shown with. */
export const PRODUCT_FILES_MAX = 20;
export const PRODUCT_FILE_NAME_MAX_LENGTH = 200;

/** A product of meetings gives 1 to 20 of one type (ADR 0058). */
export const PRODUCT_MEETINGS_MIN = 1;
export const PRODUCT_MEETINGS_MAX = 20;

/** A bundle holds 2 to 20 courses and products; never another bundle. */
export const BUNDLE_ITEM_KINDS = ['course', 'product'] as const;
export type BundleItemKind = (typeof BUNDLE_ITEM_KINDS)[number];
export const BUNDLE_ITEMS_MIN = 2;
export const BUNDLE_ITEMS_MAX = 20;

/** How access to a product was given. */
export const ACCESS_SOURCES = ['purchase', 'manual', 'free'] as const;
export type AccessSource = (typeof ACCESS_SOURCES)[number];

/** A free product's confirmation link (double opt-in) is valid this long. */
export const FREE_CLAIM_VALID_MS = 24 * 60 * 60 * 1000;
/** Most claims of one product by one email within an hour. */
export const FREE_CLAIMS_PER_HOUR = 3;
/** At most this many free claims an hour for one email, across all the platform's products (no email bombing). */
export const FREE_CLAIMS_PER_EMAIL_HOUR = 10;
export const CLAIM_NAME_MAX_LENGTH = 120;
export const EMAIL_MAX_LENGTH = 254;

/** A creator's saved views of the products list (ADR 0035): most per person, and their name's and query's length. */
export const CATALOG_VIEWS_MAX = 20;
export const CATALOG_VIEW_NAME_MAX_LENGTH = 60;
export const CATALOG_VIEW_QUERY_MAX_LENGTH = 1000;

export interface SaleState {
  status: ProductStatus;
  hasPrice: boolean;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  /** An archived product sells no more, whatever its status (ADR 0035). */
  archived?: boolean;
}

/**
 * Whether a product sells at `now`: active, not archived, with a price, from its start (inclusive) until its end
 * (exclusive).
 */
export function isOnSale(
  { status, hasPrice, saleStartsAt, saleEndsAt, archived = false }: SaleState,
  now: Date,
): boolean {
  return (
    status === 'active' &&
    !archived &&
    hasPrice &&
    (saleStartsAt === null || saleStartsAt <= now) &&
    (saleEndsAt === null || now < saleEndsAt)
  );
}

/** A product's promo price (ADR 0035): an amount in its currency, from `startsAt` until `endsAt`. */
export interface PromoState {
  amount: number;
  startsAt: Date;
  endsAt: Date;
}

/** Whether the promo applies at `now`: from its start (inclusive) until its end (exclusive). */
export function isPromoActive(promo: PromoState | null, now: Date): boolean {
  return promo !== null && promo.startsAt <= now && now < promo.endsAt;
}

/**
 * The price a product sells at `now`: its promo while that applies, with the regular price struck through unless a
 * higher "compare at" price is set; otherwise the price as it is. A promo never raises the price.
 */
export function effectivePrice<Price extends { amount: number; compareAt: number | null }>(
  price: Price,
  promo: PromoState | null,
  now: Date,
): Price {
  // A promo is lower than the price (`checkPromo` on save); one that is not, written by any other path, is ignored.
  if (!promo || !isPromoActive(promo, now) || promo.amount >= price.amount) return price;
  return {
    ...price,
    amount: promo.amount,
    compareAt: Math.max(price.compareAt ?? 0, price.amount),
  };
}
