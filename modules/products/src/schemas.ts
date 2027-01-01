import { z } from 'zod';
import {
  BUNDLE_ITEMS_MAX,
  BUNDLE_ITEMS_MIN,
  BUNDLE_ITEM_KINDS,
  CATALOG_VIEW_NAME_MAX_LENGTH,
  CATALOG_VIEW_QUERY_MAX_LENGTH,
  CLAIM_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  PRODUCT_CURRENCIES,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_FILE_NAME_MAX_LENGTH,
  PRODUCT_INSTALLMENTS_MAX,
  PRODUCT_INSTALLMENTS_MIN,
  PRODUCT_KINDS,
  PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
  PRODUCT_MEETINGS_MAX,
  PRODUCT_MEETINGS_MIN,
  PRODUCT_PRICE_MAX,
  PRODUCT_SLUG,
  PRODUCT_SLUG_MAX_LENGTH,
  PRODUCT_STATUSES,
  PRODUCT_TITLE_MAX_LENGTH,
  PRODUCT_TITLE_MIN_LENGTH,
} from './rules';

// What the module saves, checked whatever the screen checked (CLAUDE.md invariant 11). The web forms show the same
// rules inline through `@openeduro/products/rules`.

const amount = z.number().int().min(0).max(PRODUCT_PRICE_MAX);

/** A price in minor units (0 is free), a compare-at price above it, and installments only for a paid product. */
export const PRODUCT_PRICE_SCHEMA = z
  .object({
    amount,
    currency: z.enum(PRODUCT_CURRENCIES),
    compareAt: amount.nullable().default(null),
    installments: z
      .number()
      .int()
      .min(PRODUCT_INSTALLMENTS_MIN)
      .max(PRODUCT_INSTALLMENTS_MAX)
      .nullable()
      .default(null),
  })
  .refine((price) => price.compareAt === null || price.compareAt > price.amount, {
    path: ['compareAt'],
  })
  .refine((price) => price.installments === null || price.amount > 0, {
    path: ['installments'],
  });
export type ProductPriceInput = z.input<typeof PRODUCT_PRICE_SCHEMA>;

const fields = {
  title: z.string().trim().min(PRODUCT_TITLE_MIN_LENGTH).max(PRODUCT_TITLE_MAX_LENGTH),
  slug: z.string().max(PRODUCT_SLUG_MAX_LENGTH).regex(PRODUCT_SLUG),
  /** Shown in the catalogue and at checkout; empty is none. */
  description: z
    .string()
    .trim()
    .max(PRODUCT_DESCRIPTION_MAX_LENGTH)
    .nullable()
    .transform((text) => text || null),
  /** Null while the product has no price: it cannot be activated. */
  price: PRODUCT_PRICE_SCHEMA.nullable(),
  /** Given for a sign-up instead of a payment (mockup ProductEditor). */
  leadMagnet: z.boolean(),
  /** A free product goes out only after its email is confirmed (double opt-in). */
  requireConfirmation: z.boolean(),
  saleStartsAt: z.date().nullable(),
  saleEndsAt: z.date().nullable(),
  /** Rich text HTML (ADR 0035); the module cleans it through the allowlist when it saves. Empty is none. */
  longDescription: z
    .string()
    .max(PRODUCT_LONG_DESCRIPTION_MAX_LENGTH)
    .nullable()
    .transform((text) => (text?.trim() ? text : null)),
  /** A lower price for a time (ADR 0035), in the price's currency. */
  promo: z
    .object({
      amount: z.number().int().min(1).max(PRODUCT_PRICE_MAX),
      startsAt: z.date(),
      endsAt: z.date(),
    })
    .nullable(),
};

type ProductFields = { [K in keyof typeof fields]: z.output<(typeof fields)[K]> };

function checkProduct(product: ProductFields, ctx: z.RefinementCtx): void {
  // Mockup ProductEditor: "Lead magnet musi mieć cenę 0".
  if (product.leadMagnet && product.price?.amount !== 0) {
    ctx.addIssue({ code: 'custom', path: ['price'], message: 'A lead magnet costs 0' });
  }
  if (product.saleStartsAt && product.saleEndsAt && product.saleEndsAt <= product.saleStartsAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['saleEndsAt'],
      message: 'The sale ends after it starts',
    });
  }
  checkPromo(product, ctx);
}

/** A promo lowers a paid price (never a lead magnet's), for a time inside the sale window when one is set. */
function checkPromo(product: ProductFields, ctx: z.RefinementCtx): void {
  const { promo, price } = product;
  if (!promo) return;
  const issue = (field: 'amount' | 'startsAt' | 'endsAt', message: string) =>
    ctx.addIssue({ code: 'custom', path: ['promo', field], message });
  if (!price || price.amount === 0 || product.leadMagnet || promo.amount >= price.amount) {
    issue('amount', 'A promo is below a paid price');
  }
  if (promo.endsAt <= promo.startsAt) issue('endsAt', 'The promo ends after it starts');
  if (product.saleStartsAt && promo.startsAt < product.saleStartsAt) {
    issue('startsAt', 'The promo starts within the sale');
  }
  if (product.saleEndsAt && promo.endsAt > product.saleEndsAt) {
    issue('endsAt', 'The promo ends within the sale');
  }
}

/** The editor's form: every field, as saved. */
export const PRODUCT_SCHEMA = z.object(fields).superRefine(checkProduct);
export type ProductInput = z.input<typeof PRODUCT_SCHEMA>;

/** A new product: its kind (fixed from then on), title and address; the rest starts empty. */
export const NEW_PRODUCT_SCHEMA = z
  .object({
    kind: z.enum(PRODUCT_KINDS),
    title: fields.title,
    slug: fields.slug,
    description: fields.description.default(null),
    price: fields.price.default(null),
    leadMagnet: fields.leadMagnet.default(false),
    requireConfirmation: fields.requireConfirmation.default(true),
    saleStartsAt: fields.saleStartsAt.default(null),
    saleEndsAt: fields.saleEndsAt.default(null),
    longDescription: fields.longDescription.default(null),
    promo: fields.promo.default(null),
  })
  .superRefine(checkProduct);
export type NewProductInput = z.input<typeof NEW_PRODUCT_SCHEMA>;

/** Most products on one page of the list. */
export const LIST_PAGE_SIZE_MAX = 100;

export const LIST_PRODUCTS_SCHEMA = z.object({
  kind: z.enum(PRODUCT_KINDS).optional(),
  status: z.enum(PRODUCT_STATUSES).optional(),
  query: z.string().optional(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(LIST_PAGE_SIZE_MAX),
});
export type ListProductsInput = z.input<typeof LIST_PRODUCTS_SCHEMA>;

export const PRODUCT_FILE_NAME_SCHEMA = z.string().trim().min(1).max(PRODUCT_FILE_NAME_MAX_LENGTH);

/** A file uploaded for products; shown under its stored name unless named here. */
export const PRODUCT_FILE_SCHEMA = z.object({
  fileId: z.uuid(),
  name: PRODUCT_FILE_NAME_SCHEMA.optional(),
});
export type ProductFileInput = z.input<typeof PRODUCT_FILE_SCHEMA>;

/** What a product of meetings gives; the app checks that the platform has the type. */
export const PRODUCT_MEETINGS_SCHEMA = z.object({
  typeId: z.uuid(),
  count: z.number().int().min(PRODUCT_MEETINGS_MIN).max(PRODUCT_MEETINGS_MAX),
});
export type ProductMeetings = z.output<typeof PRODUCT_MEETINGS_SCHEMA>;

/** A bundle's courses and products, in order, each once. */
export const BUNDLE_ITEMS_SCHEMA = z
  .array(z.object({ kind: z.enum(BUNDLE_ITEM_KINDS), refId: z.uuid() }))
  .min(BUNDLE_ITEMS_MIN)
  .max(BUNDLE_ITEMS_MAX)
  .refine(
    (items) => new Set(items.map((item) => `${item.kind}:${item.refId}`)).size === items.length,
  );
export type BundleItemsInput = z.input<typeof BUNDLE_ITEMS_SCHEMA>;

/** A claim of a free product: the email is kept trimmed and in lowercase, so one address is one address. */
export const FREE_CLAIM_SCHEMA = z.object({
  productId: z.uuid(),
  email: z.string().trim().toLowerCase().pipe(z.email().max(EMAIL_MAX_LENGTH)),
  name: z.string().trim().min(1).max(CLAIM_NAME_MAX_LENGTH),
  now: z.date(),
});
export type FreeClaimInput = z.input<typeof FREE_CLAIM_SCHEMA>;

/** A saved view of the products list (ADR 0035): its name and the list's query string, never row data. */
export const CATALOG_VIEW_SCHEMA = z.object({
  userId: z.uuid(),
  name: z.string().trim().min(1).max(CATALOG_VIEW_NAME_MAX_LENGTH),
  query: z.string().max(CATALOG_VIEW_QUERY_MAX_LENGTH),
});
export type CatalogViewInput = z.input<typeof CATALOG_VIEW_SCHEMA>;
