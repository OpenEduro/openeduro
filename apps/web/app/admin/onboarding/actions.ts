'use server';

import { tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import {
  ABOUT_SCHEMA,
  LOCALE_SETTINGS_SCHEMA,
  saveAbout,
  saveLocaleSettings,
  type AboutInput,
} from '@openeduro/organization';
import { headers } from 'next/headers';
import { getAuth } from '../../../lib/auth';
import { getOrm } from '../../../lib/db';
import {
  localeErrors,
  platformErrors,
  platformFailure,
  type LocaleValues,
  type OnboardingFieldError,
  type PlatformValues,
} from '../../../lib/onboarding-forms';
import { requireSession } from '../../../lib/session';

// Server actions of the onboarding wizard (ADR 0014): they validate, call @openeduro/auth and the organization
// module, and report back in a form the wizard can show. No business rules live here.

export type StepResult =
  | { ok: true }
  | { ok: false; fields: Partial<Record<string, OnboardingFieldError>> }
  | { ok: false; failure: 'blocked' | 'unexpected' };

const UNEXPECTED: StepResult = { ok: false, failure: 'unexpected' };

function errorCode(error: unknown): string {
  const code = (error as { body?: { code?: unknown } } | null)?.body?.code;
  return typeof code === 'string' ? code : '';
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
  const platform = { name: String(values.name).trim(), address: String(values.address) };
  const fields = platformErrors(platform);
  if (hasErrors(fields)) return { ok: false, fields };
  const answers = about === null ? null : ABOUT_SCHEMA.safeParse(about);
  if (answers && !answers.success) return UNEXPECTED;

  const requestHeaders = await headers();
  const body = { name: platform.name, slug: platform.address };
  let tenantId = tenantIdOf(session);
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
  const fields = localeErrors(values);
  if (hasErrors(fields)) return { ok: false, fields };
  const settings = LOCALE_SETTINGS_SCHEMA.safeParse(values);
  if (!settings.success) return UNEXPECTED;
  await withTenant(await getOrm(), tenantId, (em) =>
    saveLocaleSettings({ em, tenantId }, settings.data),
  );
  return { ok: true };
}
