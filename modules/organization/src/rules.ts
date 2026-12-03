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

export const DEFAULT_TIME_ZONE = 'Europe/Warsaw';

/** IANA time zones this runtime knows, e.g. Europe/Warsaw. */
export function timeZones(): readonly string[] {
  return Intl.supportedValuesOf('timeZone');
}

export function isTimeZone(value: string): boolean {
  return timeZones().includes(value);
}
