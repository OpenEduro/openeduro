// Answers and settings of the Onboarding mockups (ADR 0014). Browsers load this file through
// `@openeduro/organization/rules` for inline validation, so it must stay free of server-only imports.

export const ROLES = ['coach', 'trainer', 'consultant', 'other'] as const;
export type Role = (typeof ROLES)[number];

/** What the creator wants to sell; it shapes the "Pierwsze kroki" list. */
export const OFFERS = ['courses', 'consultations', 'community', 'digital'] as const;
export type Offer = (typeof OFFERS)[number];

export const ORIGINS = ['new', 'moving'] as const;
export type Origin = (typeof ORIGINS)[number];

export const ROLE_OTHER_MIN_LENGTH = 2;
export const ROLE_OTHER_MAX_LENGTH = 60;

/** Languages the app ships (ADR 0011); a tenant adds others through overrides later. */
export const LOCALES = ['pl', 'en'] as const;
export type PlatformLocale = (typeof LOCALES)[number];

/** Currencies the payments plan supports (CLAUDE.md invariant 8). */
export const CURRENCIES = ['PLN', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** The catalogue's own headline and the line under it (mockup Storefront). */
export const CATALOGUE_HEADLINE_MAX_LENGTH = 100;
export const CATALOGUE_TAGLINE_MAX_LENGTH = 160;

export const DEFAULT_TIME_ZONE = 'Europe/Warsaw';

/** IANA time zones this runtime knows, e.g. Europe/Warsaw. */
export function timeZones(): readonly string[] {
  return Intl.supportedValuesOf('timeZone');
}

export function isTimeZone(value: string): boolean {
  return timeZones().includes(value);
}

// Step "Marka": the brand colour sits behind white text (buttons, headers), so it needs WCAG AA contrast with white.

export const BRAND_SWATCHES = [
  '#4F46E5',
  '#C2410C',
  '#0F766E',
  '#BE185D',
  '#1D4ED8',
  '#15803D',
  '#0F172A',
] as const;
export const DEFAULT_BRAND_COLOR = '#C2410C';
export const MIN_BRAND_CONTRAST = 4.5;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX_COLOR.test(value);
}

function channel(hex: string, offset: number): number {
  const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** The WCAG contrast ratio between white text and `hex` (#RRGGBB), from 1 to 21. */
export function contrastWithWhite(hex: string): number {
  const luminance = 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
  return 1.05 / (luminance + 0.05);
}

// Step "Dane do faktur": who sells. A private person sells as unregistered activity (działalność nierejestrowana):
// no NIP, always VAT-exempt, receipts instead of invoices (PLAN Phase 3).

export const SELLER_KINDS = ['sole_trader', 'company', 'private'] as const;
export type SellerKind = (typeof SELLER_KINDS)[number];

export const VAT_STATUSES = ['active', 'exempt'] as const;
export type VatStatus = (typeof VAT_STATUSES)[number];

export const SELLER_NAME_MIN_LENGTH = 2;
export const SELLER_NAME_MAX_LENGTH = 200;
export const STREET_MIN_LENGTH = 3;
export const STREET_MAX_LENGTH = 120;
export const CITY_MIN_LENGTH = 2;
export const CITY_MAX_LENGTH = 80;
export const POSTAL_CODE = /^\d{2}-\d{3}$/;

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

/** The NIP without the spaces and dashes people type. */
export function normalizeNip(value: string): string {
  return value.replace(/[\s-]/g, '');
}

/**
 * Ten digits whose weighted sum modulo 11 equals the last one (a remainder of 10 is never valid). All zeros pass
 * that check but are no NIP. This checks the form only, not that the NIP is registered.
 */
export function isNip(value: string): boolean {
  const digits = normalizeNip(value);
  if (!/^\d{10}$/.test(digits) || digits === '0000000000') return false;
  const sum = NIP_WEIGHTS.reduce(
    (total, weight, index) => total + weight * Number(digits[index]),
    0,
  );
  return sum % 11 === Number(digits[9]);
}
