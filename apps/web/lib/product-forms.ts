// Browser-safe: the product editor imports this file, so it takes only types from the modules and the rules from
// their browser-safe entry points.
import { courseSlug, isCalendarDate } from '@openeduro/courses/rules';
import type {
  BundleItem,
  NewProductInput,
  ProductInput,
  ProductPrice,
  ProductPriceInput,
} from '@openeduro/products';
import {
  BUNDLE_ITEMS_MAX,
  BUNDLE_ITEMS_MIN,
  PRODUCT_CURRENCIES,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_FILE_NAME_MAX_LENGTH,
  PRODUCT_INSTALLMENTS_MAX,
  PRODUCT_INSTALLMENTS_MIN,
  PRODUCT_KINDS,
  PRODUCT_PRICE_MAX,
  PRODUCT_SLUG,
  PRODUCT_SLUG_MAX_LENGTH,
  PRODUCT_TITLE_MAX_LENGTH,
  PRODUCT_TITLE_MIN_LENGTH,
  type ProductCurrency,
  type ProductKind,
  type ProductStatus,
} from '@openeduro/products/rules';
import { calendarDay, endOfDay, previousDay } from './calendar';
import { errorNamed } from './course-forms';
import { mediaNotice, type MediaNotice } from './media-forms';
import { coursePriceValues, parseMoney } from './price-forms';

// What the product screens (PLAN 3, mockup ProductEditor) show for each field and each refusal of the products
// module. Messages live under `web.products.editor.errors`; these helpers only pick the key and its ICU values, and
// build what the module's schemas accept. The module checks everything again.

export type ProductErrorKey =
  | 'required'
  | 'minLength'
  | 'maxLength'
  | 'slugFormat'
  | 'slugTaken'
  | 'price'
  | 'number'
  | 'integer'
  | 'valueMin'
  | 'valueMax'
  | 'compareAtLow'
  | 'installmentsFree'
  | 'leadMagnetPrice'
  | 'priceRequired'
  | 'activateNoFile'
  | 'notReadyFile'
  | 'notReadyBundle'
  | 'bundleMin'
  | 'bundleMax'
  | 'invalidItem'
  | 'date'
  | 'saleEndBeforeStart'
  | 'invalid'
  | 'limitReached';

export interface ProductFieldError {
  key: ProductErrorKey;
  values?: Record<string, number>;
}

/** The editor's fields, in the order of its tabs. */
export const PRODUCT_FIELDS = [
  'title',
  'slug',
  'description',
  'price',
  'currency',
  'compareAt',
  'installments',
  'leadMagnet',
  'requireConfirmation',
  'items',
  'status',
  'saleFrom',
  'saleTo',
] as const;
export type ProductField = (typeof PRODUCT_FIELDS)[number];

export type ProductFieldErrors = Partial<Record<ProductField, ProductFieldError>>;

/** Drops fields without an error, so `{}` means the form is valid. */
function only(errors: Partial<Record<ProductField, ProductFieldError | undefined>>) {
  return Object.fromEntries(
    Object.entries(errors).filter(([, error]) => error !== undefined),
  ) as ProductFieldErrors;
}

function lengthError(value: string, min: number, max: number): ProductFieldError | undefined {
  const text = value.trim();
  if (text === '') return { key: 'required' };
  if (text.length < min) return { key: 'minLength', values: { min } };
  if (text.length > max) return { key: 'maxLength', values: { max, count: text.length } };
  return undefined;
}

function slugError(slug: string): ProductFieldError | undefined {
  const text = slug.trim();
  if (text === '') return { key: 'required' };
  if (text.length > PRODUCT_SLUG_MAX_LENGTH) {
    return { key: 'maxLength', values: { max: PRODUCT_SLUG_MAX_LENGTH, count: text.length } };
  }
  return PRODUCT_SLUG.test(text) ? undefined : { key: 'slugFormat' };
}

// ---- New product -----------------------------------------------------------------------------------------------

export interface NewProductValues {
  /** From `?kind=` of the list's "+ Nowy"; fixed once the product exists. */
  kind: ProductKind;
  title: string;
  slug: string;
}

/** The kind asked for in the link (`?kind=file|bundle`); anything else starts with a file product. */
export function newProductKind(param: string | readonly string[] | undefined): ProductKind {
  const value = Array.isArray(param) ? param[0] : param;
  return PRODUCT_KINDS.find((kind) => kind === value) ?? 'file';
}

export function newProductErrors(values: NewProductValues): ProductFieldErrors {
  return only({
    title: lengthError(values.title, PRODUCT_TITLE_MIN_LENGTH, PRODUCT_TITLE_MAX_LENGTH),
    slug: slugError(values.slug),
  });
}

/**
 * The values after the name changes. The address follows the name while it is empty or still the one built from the
 * name; once the creator types another address, it stays.
 */
export function newProductTitle(values: NewProductValues, title: string): NewProductValues {
  const follows = values.slug === '' || values.slug === courseSlug(values.title);
  return { ...values, title, slug: follows ? courseSlug(title) : values.slug };
}

/** What `createProduct` gets; NEW_PRODUCT_SCHEMA checks it again. */
export function newProductPayload(values: NewProductValues): NewProductInput {
  return { kind: values.kind, title: values.title.trim(), slug: values.slug.trim() };
}

// ---- ProductEditor ---------------------------------------------------------------------------------------------

export interface ProductValues {
  title: string;
  slug: string;
  /** "Krótki opis": empty is none. */
  description: string;
  /** "Cena": empty is no price yet (a draft); 0 is free. */
  price: string;
  currency: ProductCurrency;
  /** "Cena przekreślona": empty is none. */
  compareAt: string;
  /** "Raty": empty is none; 2–12 of a paid product. */
  installments: string;
  leadMagnet: boolean;
  /** "Wymagaj potwierdzenia e-mailem (double opt-in)". */
  requireConfirmation: boolean;
  status: ProductStatus;
  /** "Sprzedaż od" / "Sprzedaż do": days (`YYYY-MM-DD`) in the platform's time zone; empty is open. */
  saleFrom: string;
  saleTo: string;
  /** A bundle's courses and file products, in order. */
  items: BundleItem[];
}

/** What the editor reads of a saved product (`ProductDetail` of the module). */
export interface ProductView {
  title: string;
  slug: string;
  description: string | null;
  status: ProductStatus;
  price: ProductPrice | null;
  leadMagnet: boolean;
  requireConfirmation: boolean;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  items: readonly BundleItem[];
}

/** The saved product as the form shows it; a product without a price shows the platform's currency. */
export function productValues(
  product: ProductView,
  timeZone: string,
  currency?: string,
): ProductValues {
  const price = coursePriceValues(product.price, currency);
  return {
    title: product.title,
    slug: product.slug,
    description: product.description ?? '',
    price: price.price,
    currency: PRODUCT_CURRENCIES.find((code) => code === price.currency) ?? 'PLN',
    compareAt: price.compareAt,
    installments: price.installments,
    leadMagnet: product.leadMagnet,
    requireConfirmation: product.requireConfirmation,
    status: product.status,
    saleFrom: product.saleStartsAt ? calendarDay(product.saleStartsAt, timeZone) : '',
    saleTo: product.saleEndsAt ? calendarDay(product.saleEndsAt, timeZone) : '',
    items: product.items.map(({ kind, refId }) => ({ kind, refId })),
  };
}

/** What the rules need to know of the saved product besides the form. */
export interface ProductContent {
  kind: ProductKind;
  /** Files the product has (they are uploaded and saved one by one, outside the form). */
  files: number;
  /** Bundle items saved: once a bundle has them, it keeps 2–20. */
  savedItems: number;
  savedStatus: ProductStatus;
}

/** The saved product as the rules read it. */
export function productContent(product: {
  kind: ProductKind;
  status: ProductStatus;
  files: readonly unknown[];
  items: readonly unknown[];
}): ProductContent {
  return {
    kind: product.kind,
    files: product.files.length,
    savedItems: product.items.length,
    savedStatus: product.status,
  };
}

const MINOR_PER_MAJOR = 100;

/** Whether the creator typed a price; empty is a product without one. */
const hasPrice = (values: Pick<ProductValues, 'price'>) => values.price.trim() !== '';

function moneyError(text: string): ProductFieldError | undefined {
  const amount = parseMoney(text);
  if (amount === null) return { key: 'price' };
  if (amount > PRODUCT_PRICE_MAX) {
    return { key: 'valueMax', values: { max: PRODUCT_PRICE_MAX / MINOR_PER_MAJOR } };
  }
  return undefined;
}

function installmentsError(text: string, amount: number): ProductFieldError | undefined {
  if (text === '') return undefined;
  if (amount === 0) return { key: 'installmentsFree' };
  if (!/^\d+$/.test(text)) return { key: /^\d+[.,]\d*$/.test(text) ? 'integer' : 'number' };
  const count = Number(text);
  if (count < PRODUCT_INSTALLMENTS_MIN) {
    return { key: 'valueMin', values: { min: PRODUCT_INSTALLMENTS_MIN } };
  }
  if (count > PRODUCT_INSTALLMENTS_MAX) {
    return { key: 'valueMax', values: { max: PRODUCT_INSTALLMENTS_MAX } };
  }
  return undefined;
}

/** "Cena", "Cena przekreślona" and "Raty"; an empty price leaves the other two unchecked (they are not sent). */
function priceErrors(values: ProductValues): ProductFieldErrors {
  if (!hasPrice(values)) return {};
  const price = moneyError(values.price);
  if (price) return { price };
  const amount = parseMoney(values.price) ?? 0;
  const compareText = values.compareAt.trim();
  const compareAt = compareText === '' ? undefined : parseMoney(compareText);
  return only({
    compareAt:
      compareAt === undefined
        ? undefined
        : (moneyError(compareText) ??
          ((compareAt ?? 0) <= amount ? { key: 'compareAtLow' } : undefined)),
    installments: installmentsError(values.installments.trim(), amount),
  });
}

/** A lead magnet costs 0 (mockup: "Lead magnet musi mieć cenę 0."); an active product keeps a price. */
function sellingErrors(values: ProductValues): ProductFieldErrors {
  const amount = hasPrice(values) ? parseMoney(values.price) : null;
  if (values.leadMagnet && amount !== 0) return { price: { key: 'leadMagnetPrice' } };
  if (values.status === 'active' && !hasPrice(values)) return { price: { key: 'priceRequired' } };
  return {};
}

function itemsError(values: ProductValues, content: ProductContent): ProductFieldError | undefined {
  if (content.kind !== 'bundle') return undefined;
  const count = values.items.length;
  if (count > BUNDLE_ITEMS_MAX) return { key: 'bundleMax', values: { max: BUNDLE_ITEMS_MAX } };
  // A draft may wait without items; once it has any, or sells, it has 2 at least.
  const needed = count > 0 || content.savedItems > 0 || values.status === 'active';
  return needed && count < BUNDLE_ITEMS_MIN
    ? { key: 'bundleMin', values: { min: BUNDLE_ITEMS_MIN } }
    : undefined;
}

/** Activating a file product needs a file (the module checks it is ready); an active one is left to the module. */
function statusError(
  values: ProductValues,
  content: ProductContent,
): ProductFieldError | undefined {
  const activating = values.status === 'active' && content.savedStatus !== 'active';
  return activating && content.kind === 'file' && content.files === 0
    ? { key: 'activateNoFile' }
    : undefined;
}

function saleErrors(values: ProductValues): ProductFieldErrors {
  const dayError = (day: string): ProductFieldError | undefined =>
    day === '' || isCalendarDate(day) ? undefined : { key: 'date' };
  const errors = only({ saleFrom: dayError(values.saleFrom), saleTo: dayError(values.saleTo) });
  if (errors.saleFrom || errors.saleTo || !values.saleFrom || !values.saleTo) return errors;
  // The window runs from the start of its first day to the end of its last: one day is a window too.
  return values.saleTo < values.saleFrom ? { saleTo: { key: 'saleEndBeforeStart' } } : {};
}

export function productErrors(values: ProductValues, content: ProductContent): ProductFieldErrors {
  return {
    ...only({
      title: lengthError(values.title, PRODUCT_TITLE_MIN_LENGTH, PRODUCT_TITLE_MAX_LENGTH),
      slug: slugError(values.slug),
      description:
        values.description.trim().length > PRODUCT_DESCRIPTION_MAX_LENGTH
          ? {
              key: 'maxLength',
              values: {
                max: PRODUCT_DESCRIPTION_MAX_LENGTH,
                count: values.description.trim().length,
              },
            }
          : undefined,
      items: itemsError(values, content),
      status: statusError(values, content),
    }),
    ...sellingErrors(values),
    ...priceErrors(values),
    ...saleErrors(values),
  };
}

function pricePayload(values: ProductValues): ProductPriceInput | null {
  const amount = hasPrice(values) ? parseMoney(values.price) : null;
  if (amount === null) return null;
  const compareAt = values.compareAt.trim();
  const installments = values.installments.trim();
  return {
    amount,
    currency: values.currency,
    compareAt: compareAt === '' ? null : parseMoney(compareAt),
    installments: installments === '' || amount === 0 ? null : Number(installments),
  };
}

/** The first moment of `day` in `timeZone`. */
const startOfDay = (day: string, timeZone: string) =>
  new Date(endOfDay(previousDay(day), timeZone).getTime() + 1);

/** What `updateProduct` gets; PRODUCT_SCHEMA checks it again. The sale window covers whole days of the platform. */
export function productPayload(values: ProductValues, timeZone: string): ProductInput {
  return {
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim() || null,
    price: pricePayload(values),
    leadMagnet: values.leadMagnet,
    requireConfirmation: values.requireConfirmation,
    saleStartsAt: values.saleFrom ? startOfDay(values.saleFrom, timeZone) : null,
    saleEndsAt: values.saleTo ? endOfDay(values.saleTo, timeZone) : null,
  };
}

// ---- Bundle items ----------------------------------------------------------------------------------------------

const sameItem = (a: BundleItem, b: BundleItem) => a.kind === b.kind && a.refId === b.refId;

/** The items with `item` chosen (at the end) or not. */
export function toggledItem(
  items: readonly BundleItem[],
  item: BundleItem,
  chosen: boolean,
): BundleItem[] {
  const rest = items.filter((other) => !sameItem(other, item));
  return chosen ? [...rest, { kind: item.kind, refId: item.refId }] : rest;
}

/** Whether the bundle's items differ from the saved ones, their order included. */
export function bundleItemsChanged(
  items: readonly BundleItem[],
  saved: readonly BundleItem[],
): boolean {
  return (
    items.length !== saved.length ||
    items.some((item, index) => {
      const other = saved[index];
      return !other || !sameItem(item, other);
    })
  );
}

// ---- Tabs ------------------------------------------------------------------------------------------------------

/** Mockup ProductEditor's tabs: Podstawowe, Cena, Zawartość, Dostępność. */
export const PRODUCT_TABS = ['basics', 'price', 'content', 'availability'] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];

const FIELD_TAB: Readonly<Record<ProductField, ProductTab>> = {
  title: 'basics',
  slug: 'basics',
  description: 'basics',
  price: 'price',
  currency: 'price',
  compareAt: 'price',
  installments: 'price',
  leadMagnet: 'price',
  requireConfirmation: 'price',
  items: 'content',
  status: 'availability',
  saleFrom: 'availability',
  saleTo: 'availability',
};

const tabOf = (field: string): ProductTab | undefined =>
  PRODUCT_FIELDS.find((known) => known === field) && FIELD_TAB[field as ProductField];

/** The first tab (in their order) with an error: a failed save opens it. */
export function firstTabWithError(errors: ProductFieldErrors): ProductTab | null {
  const tabs = new Set(Object.keys(errors).map(tabOf));
  return PRODUCT_TABS.find((tab) => tabs.has(tab)) ?? null;
}

/** How many errors each tab holds, for the count next to its name. */
export function errorCountByTab(errors: ProductFieldErrors): Record<ProductTab, number> {
  const counts: Record<ProductTab, number> = { basics: 0, price: 0, content: 0, availability: 0 };
  for (const field of Object.keys(errors)) {
    const tab = tabOf(field);
    if (tab) counts[tab] += 1;
  }
  return counts;
}

// ---- Files -----------------------------------------------------------------------------------------------------

export type Direction = 'up' | 'down';

/** Where ↑ or ↓ takes a file, or null at the ends (the non-drag way to order them, invariant 12). */
export function fileStep(
  files: readonly { id: string }[],
  fileId: string,
  direction: Direction,
): number | null {
  const index = files.findIndex((file) => file.id === fileId);
  if (index < 0) return null;
  const target = direction === 'up' ? index - 1 : index + 1;
  return target >= 0 && target < files.length ? target : null;
}

/** "Zmień nazwę" of a file. */
export function productFileNameError(name: string): ProductFieldError | undefined {
  return lengthError(name, 1, PRODUCT_FILE_NAME_MAX_LENGTH);
}

/** What a product file action answers when refused: a media notice, or the last file of an active product. */
export type ProductFileNotice = MediaNotice | 'lastFile';

const FILE_NOTICES: Readonly<Record<string, ProductFileNotice>> = {
  'too-many-files': 'tooManyFiles',
  'not-ready': 'lastFile',
  'invalid-file': 'invalidFile',
  'not-found': 'notFound',
};

/** Turns what a product file action caught (ProductError, FileError, …) into the notice the screen shows. */
export function productFileNotice(error: unknown): ProductFileNotice {
  const code = errorNamed(error, 'ProductError')?.code;
  if (typeof code === 'string') return FILE_NOTICES[code] ?? 'unexpected';
  return mediaNotice(error);
}

// ---- Refusals --------------------------------------------------------------------------------------------------

export type ProductNotice = 'notFound' | 'unexpected';

/** How a refused save is shown: under fields, as a hosted edition's limit, or as a notice above the form. */
export type ProductFailure =
  | { kind: 'fields'; fields: ProductFieldErrors }
  | { kind: 'limit'; used: number; limit: number }
  | { kind: 'notice'; notice: ProductNotice };

const UNEXPECTED: ProductFailure = { kind: 'notice', notice: 'unexpected' };

/** The form field a schema issue belongs to: the price's parts and the sale window have their own fields. */
function issueField(path: readonly PropertyKey[]): ProductField | undefined {
  const [first, second] = path;
  if (first === 'price' && (second === 'compareAt' || second === 'installments')) return second;
  if (first === 'saleStartsAt') return 'saleFrom';
  if (first === 'saleEndsAt') return 'saleTo';
  return PRODUCT_FIELDS.find((field) => field === first);
}

/** Turns what a products action caught (ProductError, UsageLimitReached, ZodError or anything else) into its view. */
export function productFailure(error: unknown, kind?: ProductKind): ProductFailure {
  const refusal = errorNamed(error, 'ProductError');
  if (refusal) {
    if (refusal.code === 'slug-taken') {
      return { kind: 'fields', fields: { slug: { key: 'slugTaken' } } };
    }
    if (refusal.code === 'not-ready') {
      const key = kind === 'bundle' ? 'notReadyBundle' : 'notReadyFile';
      return { kind: 'fields', fields: { status: { key } } };
    }
    if (refusal.code === 'invalid-item') {
      return { kind: 'fields', fields: { items: { key: 'invalidItem' } } };
    }
    if (refusal.code === 'not-found') return { kind: 'notice', notice: 'notFound' };
    return UNEXPECTED;
  }
  const limit = errorNamed(error, 'UsageLimitReached');
  if (limit && typeof limit.used === 'number' && typeof limit.limit === 'number') {
    return { kind: 'limit', used: limit.used, limit: limit.limit };
  }
  const issues = errorNamed(error, 'ZodError')?.issues;
  if (Array.isArray(issues)) {
    const fields = Object.fromEntries(
      (issues as { path: readonly PropertyKey[] }[])
        .map((issue) => issueField(issue.path))
        .filter((field): field is ProductField => field !== undefined)
        .map((field) => [field, { key: 'invalid' } satisfies ProductFieldError]),
    );
    if (Object.keys(fields).length > 0) return { kind: 'fields', fields };
  }
  return UNEXPECTED;
}
