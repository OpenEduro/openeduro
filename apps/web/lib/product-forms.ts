// Browser-safe: the product editor imports this file, so it takes only types from the modules and the rules from
// their browser-safe entry points.
import { courseSlug } from '@openeduro/courses/rules';
import type {
  BundleItem,
  NewProductInput,
  ProductInput,
  ProductMeetings,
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
  PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
  PRODUCT_MEETINGS_MAX,
  PRODUCT_MEETINGS_MIN,
  PRODUCT_PRICE_MAX,
  PRODUCT_SLUG,
  PRODUCT_SLUG_MAX_LENGTH,
  PRODUCT_TITLE_MAX_LENGTH,
  PRODUCT_TITLE_MIN_LENGTH,
  type ProductCurrency,
  type ProductKind,
  type ProductStatus,
} from '@openeduro/products/rules';
import { instantOf, isWallTime, wallTime } from './calendar';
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
  | 'notReadyMeetings'
  | 'bundleMin'
  | 'bundleMax'
  | 'invalidItem'
  | 'date'
  | 'saleEndBeforeStart'
  | 'promoHigh'
  | 'promoNoPrice'
  | 'promoEndBeforeStart'
  | 'promoOutsideSale'
  | 'invalid'
  | 'limitReached';

export interface ProductFieldError {
  key: ProductErrorKey;
  values?: Record<string, number>;
}

/** The editor's fields, in the order of its sections. */
export const PRODUCT_FIELDS = [
  'title',
  'slug',
  'description',
  'longDescription',
  'price',
  'currency',
  'compareAt',
  'installments',
  'promoPrice',
  'promoFrom',
  'promoTo',
  'leadMagnet',
  'requireConfirmation',
  'items',
  'meetingType',
  'meetingCount',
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

/** The kind asked for in the link (`?kind=file|bundle|meetings`); anything else starts with a file product. */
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
  /** "Sprzedaż od" / "Sprzedaż do": dates and times (`YYYY-MM-DDTHH:mm`) of the platform; empty is open. */
  saleFrom: string;
  saleTo: string;
  /** A bundle's courses and products, in order. */
  items: BundleItem[];
  /** The type of meetings a product gives (ADR 0058) and "Liczba spotkań"; empty until they are set. */
  meetingType: string;
  meetingCount: string;
  /** "Długi opis": rich text HTML (ADR 0035); empty is none. */
  longDescription: string;
  /** "Cena promocyjna": empty is no promo; its window is a date and time of the platform. */
  promoPrice: string;
  promoFrom: string;
  promoTo: string;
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
  meetings: ProductMeetings | null;
  longDescription: string | null;
  promo: { amount: number; startsAt: Date; endsAt: Date } | null;
}

/** An amount in minor units as the price field shows it: "497.50", "697". */
function moneyText(amount: number): string {
  return coursePriceValues({ amount, currency: 'PLN', compareAt: null, installments: null }).price;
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
    saleFrom: product.saleStartsAt ? wallTime(product.saleStartsAt, timeZone) : '',
    saleTo: product.saleEndsAt ? wallTime(product.saleEndsAt, timeZone) : '',
    items: product.items.map(({ kind, refId }) => ({ kind, refId })),
    meetingType: product.meetings?.typeId ?? '',
    meetingCount: product.meetings ? String(product.meetings.count) : '',
    longDescription: product.longDescription ?? '',
    promoPrice: product.promo ? moneyText(product.promo.amount) : '',
    promoFrom: product.promo ? wallTime(product.promo.startsAt, timeZone) : '',
    promoTo: product.promo ? wallTime(product.promo.endsAt, timeZone) : '',
  };
}

/** What the rules need to know of the saved product besides the form. */
export interface ProductContent {
  kind: ProductKind;
  /** Files the product has (they are uploaded and saved one by one, outside the form). */
  files: number;
  /** Bundle items saved: once a bundle has them, it keeps 2–20. For meetings 1 once they are set: they stay set. */
  savedItems: number;
  savedStatus: ProductStatus;
}

/** The saved product as the rules read it. */
export function productContent(product: {
  kind: ProductKind;
  status: ProductStatus;
  files: readonly unknown[];
  items: readonly unknown[];
  meetings?: unknown;
}): ProductContent {
  return {
    kind: product.kind,
    files: product.files.length,
    savedItems:
      product.kind === 'meetings' ? Number(Boolean(product.meetings)) : product.items.length,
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

/** A whole number from `min` to `max`. */
function countError(text: string, min: number, max: number): ProductFieldError | undefined {
  if (!/^\d+$/.test(text)) return { key: /^\d+[.,]\d*$/.test(text) ? 'integer' : 'number' };
  const count = Number(text);
  if (count < min) return { key: 'valueMin', values: { min } };
  return count > max ? { key: 'valueMax', values: { max } } : undefined;
}

function installmentsError(text: string, amount: number): ProductFieldError | undefined {
  if (text === '') return undefined;
  if (amount === 0) return { key: 'installmentsFree' };
  return countError(text, PRODUCT_INSTALLMENTS_MIN, PRODUCT_INSTALLMENTS_MAX);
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

/** "Typ spotkania" and "Liczba spotkań": both or none, and both to sell or once they were saved. */
function meetingErrors(values: ProductValues, content: ProductContent): ProductFieldErrors {
  if (content.kind !== 'meetings') return {};
  const count = values.meetingCount.trim();
  const empty = !values.meetingType && count === '';
  if (empty && content.savedItems === 0 && values.status !== 'active') return {};
  return only({
    meetingType: values.meetingType ? undefined : { key: 'required' },
    meetingCount:
      count === ''
        ? { key: 'required' }
        : countError(count, PRODUCT_MEETINGS_MIN, PRODUCT_MEETINGS_MAX),
  });
}

/** What `saveProductMeetings` gets, or null while they are not set. */
export const meetingsPayload = ({
  meetingType,
  meetingCount,
}: Pick<ProductValues, 'meetingType' | 'meetingCount'>): ProductMeetings | null =>
  meetingType && meetingCount.trim()
    ? { typeId: meetingType, count: Number(meetingCount.trim()) }
    : null;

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

const timeError = (wall: string): ProductFieldError | undefined =>
  wall === '' || isWallTime(wall) ? undefined : { key: 'date' };

function saleErrors(values: ProductValues): ProductFieldErrors {
  const errors = only({ saleFrom: timeError(values.saleFrom), saleTo: timeError(values.saleTo) });
  if (errors.saleFrom || errors.saleTo || !values.saleFrom || !values.saleTo) return errors;
  // Same-length `YYYY-MM-DDTHH:mm` strings of one zone compare as their instants.
  return values.saleTo <= values.saleFrom ? { saleTo: { key: 'saleEndBeforeStart' } } : {};
}

/** Whether the creator typed a promo price; without one, its dates are not sent and not checked. */
const hasPromo = (values: Pick<ProductValues, 'promoPrice'>) => values.promoPrice.trim() !== '';

function promoWindowErrors(values: ProductValues): ProductFieldErrors {
  const required = (wall: string): ProductFieldError | undefined =>
    wall === '' ? { key: 'required' } : timeError(wall);
  const errors = only({ promoFrom: required(values.promoFrom), promoTo: required(values.promoTo) });
  if (errors.promoFrom || errors.promoTo) return errors;
  if (values.promoTo <= values.promoFrom) return { promoTo: { key: 'promoEndBeforeStart' } };
  const sale = saleErrors(values);
  const outside: ProductFieldError = { key: 'promoOutsideSale' };
  return only({
    promoFrom:
      !sale.saleFrom && values.saleFrom && values.promoFrom < values.saleFrom ? outside : undefined,
    promoTo: !sale.saleTo && values.saleTo && values.promoTo > values.saleTo ? outside : undefined,
  });
}

/** "Cena promocyjna" (ADR 0035): below a paid price, never a lead magnet's, for a time inside the sale window. */
function promoErrors(values: ProductValues): ProductFieldErrors {
  if (!hasPromo(values)) return {};
  const promo = moneyError(values.promoPrice);
  if (promo) return { promoPrice: promo };
  const amount = hasPrice(values) ? parseMoney(values.price) : null;
  if (amount === null || amount === 0 || values.leadMagnet) {
    return { promoPrice: { key: 'promoNoPrice' } };
  }
  if ((parseMoney(values.promoPrice) ?? 0) >= amount) return { promoPrice: { key: 'promoHigh' } };
  return promoWindowErrors(values);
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
      longDescription:
        values.longDescription.length > PRODUCT_LONG_DESCRIPTION_MAX_LENGTH
          ? {
              key: 'maxLength',
              values: {
                max: PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
                count: values.longDescription.length,
              },
            }
          : undefined,
      items: itemsError(values, content),
      status: statusError(values, content),
    }),
    ...meetingErrors(values, content),
    ...sellingErrors(values),
    ...priceErrors(values),
    ...saleErrors(values),
    ...promoErrors(values),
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

function promoPayload(values: ProductValues, timeZone: string): ProductInput['promo'] {
  const amount = hasPromo(values) ? parseMoney(values.promoPrice) : null;
  if (amount === null || !values.promoFrom || !values.promoTo) return null;
  return {
    amount,
    startsAt: instantOf(values.promoFrom, timeZone),
    endsAt: instantOf(values.promoTo, timeZone),
  };
}

/** What `updateProduct` gets; PRODUCT_SCHEMA checks it again. The windows are dates and times of the platform. */
export function productPayload(values: ProductValues, timeZone: string): ProductInput {
  return {
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim() || null,
    price: pricePayload(values),
    leadMagnet: values.leadMagnet,
    requireConfirmation: values.requireConfirmation,
    saleStartsAt: values.saleFrom ? instantOf(values.saleFrom, timeZone) : null,
    saleEndsAt: values.saleTo ? instantOf(values.saleTo, timeZone) : null,
    longDescription: values.longDescription.trim() ? values.longDescription : null,
    promo: promoPayload(values, timeZone),
  };
}

// ---- Price summary and sale countdown --------------------------------------------------------------------------

/** What a buyer sees of the price now (ADR 0035): the price or the running promo, struck-through price and rates. */
export interface PriceSummary {
  amount: number;
  /** The price struck through: the compare-at price, or the regular one during a promo. */
  compareAt: number | null;
  /** "−40%": how much below the struck-through price, rounded. */
  discountPercent: number | null;
  /** "3 × 19,67 zł": each installment, rounded up to the grosz. */
  installment: { count: number; amount: number } | null;
  promo: boolean;
}

function promoRunning(values: ProductValues, timeZone: string, now: Date): number | null {
  if (!hasPromo(values) || !isWallTime(values.promoFrom) || !isWallTime(values.promoTo)) {
    return null;
  }
  const running =
    instantOf(values.promoFrom, timeZone) <= now && now < instantOf(values.promoTo, timeZone);
  return running ? parseMoney(values.promoPrice) : null;
}

/** The editor's price preview, or null while there is no valid price. */
export function priceSummary(
  values: ProductValues,
  timeZone: string,
  now: Date = new Date(),
): PriceSummary | null {
  const regular = hasPrice(values) ? parseMoney(values.price) : null;
  if (regular === null) return null;
  const promo = regular > 0 ? promoRunning(values, timeZone, now) : null;
  const amount = promo !== null && promo < regular ? promo : regular;
  const typed = values.compareAt.trim() === '' ? null : parseMoney(values.compareAt);
  const compareAt = amount < regular ? Math.max(regular, typed ?? 0) : typed;
  const struck = compareAt !== null && compareAt > amount ? compareAt : null;
  const count = Number(values.installments.trim());
  const installment =
    amount > 0 && Number.isInteger(count) && count >= PRODUCT_INSTALLMENTS_MIN
      ? { count, amount: Math.ceil(amount / count) }
      : null;
  return {
    amount,
    compareAt: struck,
    discountPercent: struck === null ? null : Math.round(((struck - amount) / struck) * 100),
    installment,
    promo: amount < regular,
  };
}

/** Where the sale stands next to the status: starts at, runs until, ended; null when its window is open. */
export type SaleMoment = { kind: 'startsAt' | 'endsAt' | 'ended'; at: Date } | null;

export function saleMoment(
  values: Pick<ProductValues, 'saleFrom' | 'saleTo'>,
  timeZone: string,
  now: Date = new Date(),
): SaleMoment {
  const from = isWallTime(values.saleFrom) ? instantOf(values.saleFrom, timeZone) : null;
  const to = isWallTime(values.saleTo) ? instantOf(values.saleTo, timeZone) : null;
  if (from && now < from) return { kind: 'startsAt', at: from };
  if (to && now < to) return { kind: 'endsAt', at: to };
  if (to) return { kind: 'ended', at: to };
  return null;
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

// ---- Sections --------------------------------------------------------------------------------------------------

/** The editor's sections (ADR 0035), in its order: Podstawowe, Cena, Zawartość, Dostępność. */
export const PRODUCT_SECTIONS = ['basics', 'price', 'content', 'availability'] as const;
export type ProductSection = (typeof PRODUCT_SECTIONS)[number];

const FIELD_SECTION: Readonly<Record<ProductField, ProductSection>> = {
  title: 'basics',
  slug: 'basics',
  description: 'basics',
  longDescription: 'basics',
  price: 'price',
  currency: 'price',
  compareAt: 'price',
  installments: 'price',
  promoPrice: 'price',
  promoFrom: 'price',
  promoTo: 'price',
  leadMagnet: 'price',
  requireConfirmation: 'price',
  items: 'content',
  meetingType: 'content',
  meetingCount: 'content',
  status: 'availability',
  saleFrom: 'availability',
  saleTo: 'availability',
};

const sectionOf = (field: string): ProductSection | undefined =>
  PRODUCT_FIELDS.find((known) => known === field) && FIELD_SECTION[field as ProductField];

/** The first section (in their order) with an error. */
export function firstSectionWithError(errors: ProductFieldErrors): ProductSection | null {
  const sections = new Set(Object.keys(errors).map(sectionOf));
  return PRODUCT_SECTIONS.find((section) => sections.has(section)) ?? null;
}

/** How many errors each section holds, for the count in the section list. */
export function errorCountBySection(errors: ProductFieldErrors): Record<ProductSection, number> {
  const counts: Record<ProductSection, number> = {
    basics: 0,
    price: 0,
    content: 0,
    availability: 0,
  };
  for (const field of Object.keys(errors)) {
    const section = sectionOf(field);
    if (section) counts[section] += 1;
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
  if (first === 'promo') {
    return second === 'startsAt' ? 'promoFrom' : second === 'endsAt' ? 'promoTo' : 'promoPrice';
  }
  return PRODUCT_FIELDS.find((field) => field === first);
}

const NOT_READY = {
  file: 'notReadyFile',
  bundle: 'notReadyBundle',
  meetings: 'notReadyMeetings',
} as const satisfies Record<ProductKind, ProductErrorKey>;

/** Turns what a products action caught (ProductError, UsageLimitReached, ZodError or anything else) into its view. */
export function productFailure(error: unknown, kind?: ProductKind): ProductFailure {
  const refusal = errorNamed(error, 'ProductError');
  if (refusal) {
    if (refusal.code === 'slug-taken') {
      return { kind: 'fields', fields: { slug: { key: 'slugTaken' } } };
    }
    if (refusal.code === 'not-ready') {
      const key = NOT_READY[kind ?? 'file'];
      return { kind: 'fields', fields: { status: { key } } };
    }
    if (refusal.code === 'invalid-item') {
      // A type of meetings deleted since the form loaded, or an item of a bundle.
      const field = kind === 'meetings' ? 'meetingType' : 'items';
      const key = kind === 'meetings' ? 'invalid' : 'invalidItem';
      return { kind: 'fields', fields: { [field]: { key } } };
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
