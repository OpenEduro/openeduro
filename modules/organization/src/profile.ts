import { discardFile, requireReadyFile } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { OrganizationProfile } from './entity';
import { getSeller } from './seller';
import {
  CURRENCIES,
  LOCALES,
  MIN_BRAND_CONTRAST,
  contrastWithWhite,
  isHexColor,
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
  /** #RRGGBB in capitals; white text on it has at least AA contrast. */
  brandColor: string | null;
  /** The logo (an uploaded PNG or SVG in the files module); null without one. */
  logoFileId: string | null;
  /** The creator hid the "Dokończ konfigurację" list on the dashboard. */
  setupListHidden: boolean;
  /** When the scheduled deletion runs; null when none is scheduled (ADR 0015). */
  deletionDueAt: Date | null;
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
    // It ends up in inline styles; only a #RRGGBB value written through BRAND_SCHEMA is handed out.
    brandColor: row?.brandColor && isHexColor(row.brandColor) ? row.brandColor : null,
    logoFileId: row?.logoFileId ?? null,
    setupListHidden: Boolean(row?.setupListHiddenAt),
    deletionDueAt: row?.deletionDueAt ? new Date(row.deletionDueAt) : null,
  };
}

/** Days between asking to delete the platform and the deletion (mockup DataPrivacy). */
export const DELETION_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Schedules the platform's deletion and returns when it runs. The caller emits `deletionScheduled` and, with that time,
 * `deletionDue` in the same transaction, so the worker runs the deletion then (ADR 0015, 0017).
 */
export async function scheduleDeletion(context: TenantContext, now = new Date()): Promise<Date> {
  const deletionDueAt = new Date(now.getTime() + DELETION_GRACE_DAYS * DAY_MS);
  await context.em.upsert(
    OrganizationProfile,
    { tenantId: context.tenantId, deletionDueAt },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['deletionDueAt'] },
  );
  return deletionDueAt;
}

/** Cancels a scheduled deletion; the queued job then finds nothing due and does nothing. */
export async function cancelDeletion(context: TenantContext): Promise<void> {
  await context.em.nativeUpdate(
    OrganizationProfile,
    { tenantId: context.tenantId },
    { deletionDueAt: null },
  );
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

/** Step "Marka": a colour white text stays readable on (WCAG AA, 4.5:1). */
export const BRAND_SCHEMA = z.object({
  brandColor: z
    .string()
    .refine(
      (color) => isHexColor(color) && contrastWithWhite(color) >= MIN_BRAND_CONTRAST,
      'A #RRGGBB colour with at least 4.5:1 contrast to white text',
    )
    .transform((color) => color.toUpperCase()),
});

export type BrandInput = z.input<typeof BRAND_SCHEMA>;

export async function saveBrand(context: TenantContext, input: BrandInput): Promise<void> {
  const { brandColor } = BRAND_SCHEMA.parse(input);
  await context.em.upsert(
    OrganizationProfile,
    { tenantId: context.tenantId, brandColor },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['brandColor'] },
  );
}

/**
 * Sets the platform's logo (onboarding brand step, ADR 0014): an uploaded, checked logo of the files module, or null
 * to remove it. The logo it replaces is discarded.
 */
export async function setLogo(
  context: TenantContext,
  events: EventBus,
  fileId: string | null,
): Promise<void> {
  if (fileId) await requireReadyFile(context, fileId, 'logo');
  const row = await context.em.findOne(OrganizationProfile, { tenantId: context.tenantId });
  const previous = row?.logoFileId ?? null;
  if (previous === fileId) return;
  await context.em.upsert(
    OrganizationProfile,
    { tenantId: context.tenantId, logoFileId: fileId },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['logoFileId'] },
  );
  if (previous) await discardFile(context, events, previous);
}

/** "Ukryj" on the dashboard's setup list: remembered for the platform, not the browser. */
export async function hideSetupList(context: TenantContext): Promise<void> {
  await context.em.upsert(
    OrganizationProfile,
    { tenantId: context.tenantId, setupListHiddenAt: new Date() },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['setupListHiddenAt'] },
  );
}

export type SetupTaskId = 'brand' | 'invoiceData';

export interface SetupTasks {
  hidden: boolean;
  tasks: { id: SetupTaskId; done: boolean }[];
}

/**
 * The "Dokończ konfigurację" list: the optional onboarding steps this module owns, done once their data is saved.
 * Other modules add their own tasks (payments, the first course) when they arrive (ADR 0014).
 */
export async function setupTasks(context: TenantContext): Promise<SetupTasks> {
  const profile = await getProfile(context);
  const seller = await getSeller(context);
  return {
    hidden: profile.setupListHidden,
    tasks: [
      { id: 'brand', done: profile.brandColor !== null },
      { id: 'invoiceData', done: seller !== null },
    ],
  };
}

/** The required onboarding steps are done: the panel can be used (PLAN 1.6, ADR 0014). */
export function isSetUp(profile: Profile): boolean {
  return Boolean(profile.locale && profile.currency && profile.timeZone);
}
