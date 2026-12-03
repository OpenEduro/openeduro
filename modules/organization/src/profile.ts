import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { OrganizationProfile } from './entity';
import {
  CURRENCIES,
  LOCALES,
  OFFERS,
  ORIGINS,
  ROLE_OTHER_MAX_LENGTH,
  ROLE_OTHER_MIN_LENGTH,
  ROLES,
  isTimeZone,
  type Currency,
  type Offer,
  type Origin,
  type PlatformLocale,
  type Role,
} from './rules';

/** Step "O Tobie": what the creator does and wants to sell. */
export const ABOUT_SCHEMA = z
  .object({
    role: z.enum(ROLES),
    roleOther: z.string().trim().min(ROLE_OTHER_MIN_LENGTH).max(ROLE_OTHER_MAX_LENGTH).optional(),
    offers: z.array(z.enum(OFFERS)).min(1),
    origin: z.enum(ORIGINS),
  })
  .superRefine((about, ctx) => {
    if (about.role === 'other' && !about.roleOther) {
      ctx.addIssue({ code: 'custom', path: ['roleOther'], message: 'Describe the role' });
    }
  });

/** Step "Język i waluta": defaults for students and prices. */
export const LOCALE_SETTINGS_SCHEMA = z.object({
  locale: z.enum(LOCALES),
  currency: z.enum(CURRENCIES),
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
});

export type AboutInput = z.input<typeof ABOUT_SCHEMA>;
export type LocaleSettingsInput = z.input<typeof LOCALE_SETTINGS_SCHEMA>;

export interface Profile {
  role: Role | null;
  roleOther: string | null;
  offers: Offer[];
  origin: Origin | null;
  locale: PlatformLocale | null;
  currency: Currency | null;
  timeZone: string | null;
}

/** A stored value if it is one of `allowed` (rows are only written through the schemas above). */
function oneOf<T extends string>(
  allowed: readonly T[],
  value: string | null | undefined,
): T | null {
  return allowed.find((item) => item === value) ?? null;
}

const MERGE_ABOUT = ['role', 'roleOther', 'offers', 'origin'] as const;
const MERGE_LOCALE = ['locale', 'currency', 'timeZone'] as const;

/** The tenant's profile; every answer is empty until its step is saved. */
export async function getProfile(context: TenantContext): Promise<Profile> {
  const row = await context.em.findOne(OrganizationProfile, { tenantId: context.tenantId });
  return {
    role: oneOf(ROLES, row?.role),
    roleOther: row?.roleOther ?? null,
    offers: (row?.offers ?? []).flatMap((offer) => oneOf(OFFERS, offer) ?? []),
    origin: oneOf(ORIGINS, row?.origin),
    locale: oneOf(LOCALES, row?.locale),
    currency: oneOf(CURRENCIES, row?.currency),
    timeZone: row?.timeZone ?? null,
  };
}

export async function saveAbout(context: TenantContext, input: AboutInput): Promise<void> {
  const about = ABOUT_SCHEMA.parse(input);
  await context.em.upsert(
    OrganizationProfile,
    {
      tenantId: context.tenantId,
      role: about.role,
      roleOther: about.role === 'other' ? (about.roleOther ?? null) : null,
      offers: [...new Set(about.offers)],
      origin: about.origin,
    },
    { onConflictFields: ['tenantId'], onConflictMergeFields: [...MERGE_ABOUT] },
  );
}

export async function saveLocaleSettings(
  context: TenantContext,
  input: LocaleSettingsInput,
): Promise<void> {
  const settings = LOCALE_SETTINGS_SCHEMA.parse(input);
  await context.em.upsert(
    OrganizationProfile,
    { tenantId: context.tenantId, ...settings },
    { onConflictFields: ['tenantId'], onConflictMergeFields: [...MERGE_LOCALE] },
  );
}

/** The required onboarding steps are done: the panel can be used (PLAN 1.6, ADR 0014). */
export function isSetUp(profile: Profile): boolean {
  return Boolean(profile.locale && profile.currency && profile.timeZone);
}
