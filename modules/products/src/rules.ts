// Rules of the product screens (mockups ProductList, ProductEditor, ProductBuyers; PLAN 3). Browsers load this file
// through `@openeduro/products/rules` for inline validation, so it stays free of server-only imports.
import { COURSE_SLUG, COURSE_SLUG_MAX_LENGTH } from '@openeduro/courses/rules';

/** What a product sells: downloadable files, or courses and file products together. Subscriptions come later. */
export const PRODUCT_KINDS = ['file', 'bundle'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

/** A draft is seen only in the panel; an active product sells within its sale window; a retired one sells no more. */
export const PRODUCT_STATUSES = ['draft', 'active', 'retired'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PRODUCT_TITLE_MIN_LENGTH = 3;
export const PRODUCT_TITLE_MAX_LENGTH = 120;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 500;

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

/** A bundle holds 2 to 20 courses and file products; never another bundle. */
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

export interface SaleState {
  status: ProductStatus;
  hasPrice: boolean;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
}

/** Whether a product sells at `now`: active, with a price, from its start (inclusive) until its end (exclusive). */
export function isOnSale(
  { status, hasPrice, saleStartsAt, saleEndsAt }: SaleState,
  now: Date,
): boolean {
  return (
    status === 'active' &&
    hasPrice &&
    (saleStartsAt === null || saleStartsAt <= now) &&
    (saleEndsAt === null || now < saleEndsAt)
  );
}
