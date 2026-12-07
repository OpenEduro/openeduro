// Browser-safe: the course settings form imports this file, so it takes only types from the module and the rules from
// `@openeduro/courses/rules`.
import type { CoursePriceInput } from '@openeduro/courses';
import {
  COURSE_CURRENCIES,
  PRICE_INSTALLMENTS_MAX,
  PRICE_INSTALLMENTS_MIN,
  PRICE_MAX,
  PRICE_MIN,
  type CourseCurrency,
} from '@openeduro/courses/rules';
import type { FieldErrors } from './course-forms';

// "Cena" of mockup CourseSettings (PLAN 3): the price as the creator types it, checked like COURSE_PRICE_SCHEMA does
// it again in the module. Amounts are kept in minor units (invariant 8).

export interface CoursePriceValues {
  /** "Cena": empty or 0 means the course is not sold. */
  price: string;
  currency: CourseCurrency;
  /** "Cena przekreślona (opcjonalnie)". */
  compareAt: string;
  /** "Raty": empty is none; 2–12. */
  installments: string;
}

const MINOR_PER_MAJOR = 100;
const MONEY = /^(\d{1,9})(?:[.,](\d{1,2}))?$/;

/** An amount as the creator types it (`497`, `497,50`, `1 497.05`) in minor units, or null. */
export function parseMoney(text: string): number | null {
  const match = MONEY.exec(text.replace(/\s/g, ''));
  if (!match) return null;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * MINOR_PER_MAJOR + Number(fraction.padEnd(2, '0'));
}

/** An amount in minor units as the price field shows it. */
function moneyText(minor: number): string {
  return minor % MINOR_PER_MAJOR === 0
    ? String(minor / MINOR_PER_MAJOR)
    : (minor / MINOR_PER_MAJOR).toFixed(2);
}

/** The saved price as the form shows it; a course not sold shows an empty price in the platform's currency. */
export function coursePriceValues(
  price: {
    amount: number;
    currency: CourseCurrency;
    compareAt: number | null;
    installments: number | null;
  } | null,
  currency: string = 'PLN',
): CoursePriceValues {
  if (!price) {
    return {
      price: '',
      currency: COURSE_CURRENCIES.find((code) => code === currency) ?? 'PLN',
      compareAt: '',
      installments: '',
    };
  }
  return {
    price: moneyText(price.amount),
    currency: price.currency,
    compareAt: price.compareAt === null ? '' : moneyText(price.compareAt),
    installments: price.installments === null ? '' : String(price.installments),
  };
}

const isSold = (values: CoursePriceValues) => {
  const amount = parseMoney(values.price);
  return values.price.trim() !== '' && amount !== 0;
};

function installmentsError(
  values: CoursePriceValues,
  amount: number,
): FieldErrors<'installments'>['installments'] {
  const text = values.installments.trim();
  if (text === '') return undefined;
  if (!/^\d+$/.test(text)) return { key: /^\d+[.,]\d*$/.test(text) ? 'integer' : 'number' };
  const count = Number(text);
  if (count < PRICE_INSTALLMENTS_MIN) {
    return { key: 'valueMin', values: { min: PRICE_INSTALLMENTS_MIN } };
  }
  if (count > PRICE_INSTALLMENTS_MAX) {
    return { key: 'valueMax', values: { max: PRICE_INSTALLMENTS_MAX } };
  }
  const min = PRICE_MIN[values.currency];
  return Math.floor(amount / count) < min
    ? { key: 'installmentTooSmall', values: { min: min / MINOR_PER_MAJOR } }
    : undefined;
}

export function coursePriceErrors(
  values: CoursePriceValues,
): FieldErrors<'price' | 'compareAt' | 'installments'> {
  if (!isSold(values)) return {};
  const amount = parseMoney(values.price);
  if (amount === null) return { price: { key: 'price' } };
  const min = PRICE_MIN[values.currency];
  if (amount < min) return { price: { key: 'priceMin', values: { min: min / MINOR_PER_MAJOR } } };
  if (amount > PRICE_MAX) {
    return { price: { key: 'valueMax', values: { max: PRICE_MAX / MINOR_PER_MAJOR } } };
  }
  const errors: FieldErrors<'price' | 'compareAt' | 'installments'> = {};
  if (values.compareAt.trim() !== '') {
    const compareAt = parseMoney(values.compareAt);
    if (compareAt === null || compareAt > PRICE_MAX) errors.compareAt = { key: 'price' };
    else if (compareAt <= amount) errors.compareAt = { key: 'compareAtLow' };
  }
  const installments = installmentsError(values, amount);
  if (installments) errors.installments = installments;
  return errors;
}

/** What `setCoursePrice` gets; COURSE_PRICE_SCHEMA checks it again. */
export function coursePricePayload(values: CoursePriceValues): CoursePriceInput {
  const amount = parseMoney(values.price);
  if (!isSold(values) || amount === null) return { sale: 'off' };
  return {
    sale: 'on',
    amount,
    currency: values.currency,
    compareAt: values.compareAt.trim() === '' ? null : parseMoney(values.compareAt),
    installments: values.installments.trim() === '' ? null : Number(values.installments.trim()),
  };
}

/** An amount in minor units in the reader's language, e.g. `497,00 zł`. */
export function formatMoney(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    minor / MINOR_PER_MAJOR,
  );
}
