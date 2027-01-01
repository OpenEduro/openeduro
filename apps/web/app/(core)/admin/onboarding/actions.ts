'use server';

import { createFirstCourse } from '@openeduro/app';
import { tenantIdOf } from '@openeduro/auth';
import { FIRST_COURSE_SCHEMA } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { abortUpload, completeUpload, startUpload, type UploadTarget } from '@openeduro/files';
import {
  ABOUT_SCHEMA,
  BRAND_SCHEMA,
  LOCALE_SETTINGS_SCHEMA,
  SELLER_SCHEMA,
  saveAbout,
  saveBrand,
  saveLocaleSettings,
  saveSeller,
  setLogo,
  type AboutInput,
} from '@openeduro/organization';
import { headers } from 'next/headers';
import { z } from 'zod';
import { getAuth } from '../../../../lib/auth';
import { getBus } from '../../../../lib/bus';
import { getOrm } from '../../../../lib/db';
import { getStorage, usage } from '../../../../lib/media';
import { mediaNotice, type LogoView, type MediaResult } from '../../../../lib/media-forms';
import { logoView } from './logo-view';
import {
  brandErrors,
  firstCourseErrors,
  firstCourseFailure,
  firstCoursePayload,
  localeErrors,
  platformErrors,
  platformFailure,
  sellerErrors,
  sellerPayload,
  type BrandValues,
  type FirstCourseFailure,
  type FirstCourseValues,
  type LocaleValues,
  type SellerValues,
  type OnboardingFieldError,
  type PlatformValues,
} from '../../../../lib/onboarding-forms';
import type { TenantContext } from '@openeduro/platform';
import { isClosing, platformName } from '../../../../lib/platform';
import { requireSession } from '../../../../lib/session';

// Server actions of the onboarding wizard (ADR 0014): they validate, call @openeduro/auth and the organization
// module, and report back in a form the wizard can show. No business rules live here.

export type StepResult =
  | { ok: true }
  | { ok: false; fields: Partial<Record<string, OnboardingFieldError>> }
  | { ok: false; failure: 'blocked' | 'unexpected' }
  | ({ ok: false } & FirstCourseFailure);

const UNEXPECTED: StepResult = { ok: false, failure: 'unexpected' };

function errorCode(error: unknown): string {
  const code = (error as { body?: { code?: unknown } } | null)?.body?.code;
  return typeof code === 'string' ? code : '';
}

/** A text field of an action's input: server actions are public endpoints, so anything else counts as empty. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The object's fields as text, whatever the client sent. */
function texts<K extends string>(input: unknown, keys: readonly K[]): Record<K, string> {
  const record = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(keys.map((key) => [key, text(record[key])])) as Record<K, string>;
}

function errorKind(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

function hasErrors(errors: object): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * Step "Twoja platforma": creates the platform (organization) on the first save and renames or moves it afterwards.
 * The "O Tobie" answers come along, because before this step there is no tenant to keep them in.
 */
export async function savePlatform(
  values: PlatformValues,
  about: AboutInput | null,
): Promise<StepResult> {
  const session = await requireSession();
  const input = texts(values, ['name', 'address']);
  const platform = { name: input.name.trim(), address: input.address };
  const fields = platformErrors(platform);
  if (hasErrors(fields)) return { ok: false, fields };
  const answers = about === null ? null : ABOUT_SCHEMA.safeParse(about);
  if (answers && !answers.success) return UNEXPECTED;

  const requestHeaders = await headers();
  const body = { name: platform.name, slug: platform.address };
  let tenantId = tenantIdOf(session);
  // A platform waiting for its deletion is closed, its setup included (ADR 0015).
  if (tenantId && (await isClosing(tenantId))) return UNEXPECTED;
  try {
    if (tenantId) {
      await getAuth().api.updateOrganization({
        headers: requestHeaders,
        body: { organizationId: tenantId, data: body },
      });
    } else {
      tenantId =
        (await getAuth().api.createOrganization({ headers: requestHeaders, body }))?.id ?? null;
    }
  } catch (error) {
    const failure = platformFailure(errorCode(error));
    if (typeof failure === 'string') return { ok: false, failure };
    return { ok: false, fields: { [failure.field]: failure.error } };
  }
  if (!tenantId) return UNEXPECTED;
  const tenant = tenantId;
  if (answers?.success) {
    try {
      await withTenant(await getOrm(), tenant, (em) =>
        saveAbout({ em, tenantId: tenant }, answers.data),
      );
    } catch (error) {
      // The platform exists; saving again takes the update path. Only the error's kind is logged.
      console.error('Saving the onboarding answers failed:', errorKind(error));
      return UNEXPECTED;
    }
  }
  return { ok: true };
}

/** Step "Język i waluta": the last required step; afterwards the panel opens. */
export async function saveLocale(values: LocaleValues): Promise<StepResult> {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  // Platform settings belong to its owners and admins, like its name (Better Auth's organization:update).
  if (!tenantId || !(await getAuth().canManageOrganization(await headers()))) return UNEXPECTED;
  if (await isClosing(tenantId)) return UNEXPECTED;
  const locale = texts(values, ['locale', 'currency', 'timeZone']);
  const fields = localeErrors(locale);
  if (hasErrors(fields)) return { ok: false, fields };
  const settings = LOCALE_SETTINGS_SCHEMA.safeParse(locale);
  if (!settings.success) return UNEXPECTED;
  await withTenant(await getOrm(), tenantId, (em) =>
    saveLocaleSettings({ em, tenantId }, settings.data),
  );
  return { ok: true };
}

/**
 * The active platform when the signed-in user may change its settings (owner or admin, Better Auth's
 * organization:update) and it is not waiting for its deletion, or null.
 */
async function managedTenant(): Promise<string | null> {
  const session = await requireSession();
  const tenantId = tenantIdOf(session);
  if (!tenantId || !(await getAuth().canManageOrganization(await headers()))) return null;
  return (await isClosing(tenantId)) ? null : tenantId;
}

/** Runs a write for the tenant; a database failure becomes a generic answer, logged without personal data. */
async function inTenant(
  tenantId: string,
  work: (context: TenantContext) => Promise<void>,
): Promise<StepResult> {
  try {
    await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    return { ok: true };
  } catch (error) {
    console.error('Saving an onboarding step failed:', errorKind(error));
    return UNEXPECTED;
  }
}

/** Step "Marka": a colour white text stays readable on. */
export async function saveBrandStep(values: BrandValues): Promise<StepResult> {
  const tenantId = await managedTenant();
  if (!tenantId) return UNEXPECTED;
  const brand = texts(values, ['color']);
  const fields = brandErrors(brand);
  if (hasErrors(fields)) return { ok: false, fields };
  const parsed = BRAND_SCHEMA.safeParse({ brandColor: brand.color.trim() });
  if (!parsed.success) return UNEXPECTED;
  return inTenant(tenantId, (context) => saveBrand(context, parsed.data));
}

/** Step "Dane do faktur": the seller, including a private person without a NIP. */
export async function saveSellerStep(values: SellerValues): Promise<StepResult> {
  const tenantId = await managedTenant();
  if (!tenantId) return UNEXPECTED;
  const input = texts(values, [
    'kind',
    'name',
    'taxId',
    'vatStatus',
    'street',
    'postalCode',
    'city',
  ]);
  const fields = sellerErrors(input);
  if (hasErrors(fields)) return { ok: false, fields };
  const seller = SELLER_SCHEMA.safeParse(sellerPayload(input));
  if (!seller.success) return UNEXPECTED;
  return inTenant(tenantId, (context) => saveSeller(context, seller.data));
}

/** The first course's answer: its id, for "Otwórz kurs" and so that it is not created twice. */
export type FirstCourseResult = { ok: true; courseId: string } | Exclude<StepResult, { ok: true }>;

/**
 * Step "Pierwszy kurs" (PLAN 2.3c, ADR 0014): a draft course from a template or empty, named by the
 * creator; the courses module picks its address and language (`createFirstCourse`, `@openeduro/app`).
 */
export async function saveFirstCourse(values: FirstCourseValues): Promise<FirstCourseResult> {
  const tenantId = await managedTenant();
  if (!tenantId) return { ok: false, failure: 'unexpected' };
  const input = texts(values, ['start', 'title']);
  const fields = firstCourseErrors(input);
  if (hasErrors(fields)) return { ok: false, fields };
  const course = FIRST_COURSE_SCHEMA.safeParse(firstCoursePayload(input));
  if (!course.success) return { ok: false, failure: 'unexpected' };
  try {
    const from = {
      issuer: await platformName(tenantId),
      signer: (await requireSession()).user.name,
    };
    const courseId = await withTenant(await getOrm(), tenantId, (em) =>
      createFirstCourse({ em, tenantId }, usage, course.data, from),
    );
    return { ok: true, courseId };
  } catch (error) {
    const failure = firstCourseFailure(error);
    if (failure.failure === 'unexpected') {
      console.error('Creating the first course failed:', errorKind(error));
    }
    return { ok: false, ...failure };
  }
}

const PICKED_LOGO = z.object({ name: z.string().max(1000), size: z.number().int().nonnegative() });
const FILE_ID = z.string().max(100);

/** Runs a logo change for the platform; a module's refusal becomes its notice, anything else is logged by kind. */
async function inLogo<T>(
  work: (context: TenantContext) => Promise<MediaResult<T>>,
): Promise<MediaResult<T>> {
  const tenantId = await managedTenant();
  if (!tenantId) return { ok: false, notice: 'unexpected' };
  try {
    return await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const notice = mediaNotice(error);
    if (notice === 'unexpected') console.error('Changing the logo failed:', errorKind(error));
    return { ok: false, notice };
  }
}

/** "Wgraj logo" (mockup Onboarding3, step "Marka"): the signed request the browser sends the logo with. */
export async function startLogoUploadAction(
  picked: unknown,
): Promise<MediaResult<{ fileId: string; target: UploadTarget }>> {
  const input = PICKED_LOGO.safeParse(picked);
  if (!input.success) return { ok: false, notice: 'unexpected' };
  return inLogo(async (context) => {
    const plan = await startUpload(context, getStorage(), usage, {
      purpose: 'logo',
      ...input.data,
    });
    if (plan.method !== 'single') return { ok: false, notice: 'unexpected' };
    return { ok: true, value: { fileId: plan.fileId, target: plan.target } };
  });
}

/**
 * The logo arrived: the files module checks it is a safe PNG or SVG of at least 256×256 px, and it becomes the
 * platform's logo (the previous one is discarded).
 */
export async function completeLogoUploadAction(fileId: unknown): Promise<MediaResult<LogoView>> {
  const id = FILE_ID.safeParse(fileId);
  if (!id.success) return { ok: false, notice: 'unexpected' };
  const events = await getBus();
  return inLogo(async (context) => {
    const completed = await completeUpload(context, getStorage(), id.data);
    // The refused file is already deleted: answer, so that the transaction commits.
    if (!completed.ok) return { ok: false, notice: 'invalidFile' };
    await setLogo(context, events, id.data);
    const logo = await logoView(context, id.data);
    return logo ? { ok: true, value: logo } : { ok: false, notice: 'unexpected' };
  });
}

/** A logo transfer that failed: what storage received of it is deleted. */
export async function abortLogoUploadAction(fileId: unknown): Promise<MediaResult> {
  const id = FILE_ID.safeParse(fileId);
  if (!id.success) return { ok: false, notice: 'unexpected' };
  return inLogo(async (context) => {
    await abortUpload(context, getStorage(), id.data);
    return { ok: true, value: null };
  });
}

/** "Usuń" next to the logo: the platform shows its initial again. */
export async function removeLogoAction(): Promise<MediaResult> {
  const events = await getBus();
  return inLogo(async (context) => {
    await setLogo(context, events, null);
    return { ok: true, value: null };
  });
}
