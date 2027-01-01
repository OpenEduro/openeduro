'use server';

import { issueCertificateByHand } from '@openeduro/app';
import {
  SAVE_CERTIFICATE_SETTINGS_SCHEMA,
  getCertificate,
  CertificateError,
  issueMissing,
  renameCertificate,
  revokeCertificate,
  saveCourseCertificate,
} from '@openeduro/certificates';
import { REVOKE_REASONS } from '@openeduro/certificates/rules';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuth } from '../../../../../../../lib/auth';
import { getBus } from '../../../../../../../lib/bus';
import {
  certificateNotice,
  issueErrors,
  personNameError,
  revokeErrors,
  type CertificateNotice,
} from '../../../../../../../lib/certificate-forms';
import { getOrm } from '../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../lib/platform';

// The actions of mockups CertificateEditor and CertificatesIssued (ADR 0057): who asks, the shape of the input and the
// forms' own rules; the certificates module decides.

export type CertificateResult<T = null> =
  { ok: true; value: T } | { ok: false; notice: CertificateNotice };

const UNEXPECTED: CertificateResult<never> = { ok: false, notice: 'unexpected' };

/** Turns a refusal into its notice; anything else is logged by its kind only (CLAUDE.md invariant 11). */
async function answered<T>(work: () => Promise<T>): Promise<CertificateResult<T>> {
  try {
    const value = await work();
    revalidatePath('/admin/courses', 'layout');
    return { ok: true, value };
  } catch (error) {
    const notice = certificateNotice(error);
    if (notice === 'unexpected') {
      console.error(
        'A certificate action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, notice };
  }
}

const inCertificates = <T>(
  tenantId: string,
  work: (context: TenantContext, events: EventBus) => Promise<T>,
): Promise<CertificateResult<T>> =>
  answered(async () => {
    const events = await getBus();
    return withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }, events));
  });

/** "Zapisz zmiany"; answers with the settings' new revision. */
export async function saveCertificateAction(
  courseId: unknown,
  settings: unknown,
): Promise<CertificateResult<number>> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(courseId);
  const input = SAVE_CERTIFICATE_SETTINGS_SCHEMA.safeParse(settings);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  return inCertificates(tenantId, (context) => saveCourseCertificate(context, id.data, input.data));
}

/** "Wydaj im certyfikaty" (D2): to everybody who completed the course before; answers how many. */
export async function issueMissingAction(courseId: unknown): Promise<CertificateResult<number>> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(courseId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inCertificates(tenantId, (context, events) => issueMissing(context, events, id.data));
}

export type IssueResult =
  CertificateResult<string> | { ok: false; asks: 'student' | 'name' | 'anyway' };

const ISSUE_INPUT = z.object({
  email: z.string().max(320),
  name: z.string().max(200),
  anyway: z.boolean(),
});
const ASKS = { 'not-student': 'student', 'needs-name': 'name', 'not-completed': 'anyway' } as const;

/** "Wydaj ręcznie": answers with the number, or with what the dialog has to ask for first. */
export async function issueByHandAction(courseId: unknown, values: unknown): Promise<IssueResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(courseId);
  const input = ISSUE_INPUT.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const { email, name, anyway } = input.data;
  const asked = { name: name.trim() !== '', anyway: false };
  if (Object.keys(issueErrors(input.data, asked)).length > 0) return UNEXPECTED;
  const result = await answered(async () =>
    issueCertificateByHand(
      { auth: getAuth(), orm: await getOrm(), events: await getBus() },
      tenantId,
      { courseId: id.data, email, name, anyway },
    ),
  );
  if (!result.ok) return result;
  return result.value.ok
    ? { ok: true, value: result.value.certificate.number }
    : { ok: false, asks: ASKS[result.value.reason] };
}

/** The certificate belongs to the course whose screen asks. */
async function inCourse(context: TenantContext, courseId: string, certificateId: string) {
  const certificate = await getCertificate(context, certificateId);
  if (certificate?.courseId !== courseId) throw new CertificateError('not-found');
}

/** "Popraw imię i nazwisko" (D3). */
export async function renameCertificateAction(
  courseId: unknown,
  certificateId: unknown,
  name: unknown,
): Promise<CertificateResult> {
  const tenantId = await managedPlatform();
  const ids = z.tuple([z.uuid(), z.uuid()]).safeParse([courseId, certificateId]);
  const typed = z.string().safeParse(name);
  if (!tenantId || !ids.success || !typed.success || personNameError(typed.data)) return UNEXPECTED;
  const [course, id] = ids.data;
  return inCertificates(tenantId, async (context) => {
    await inCourse(context, course, id);
    await renameCertificate(context, { certificateId: id, name: typed.data });
    return null;
  });
}

const REVOKE_INPUT = z.object({
  reason: z.enum(REVOKE_REASONS),
  note: z.string(),
  understood: z.boolean(),
});

/** "Odwołaj certyfikat" (D8). */
export async function revokeCertificateAction(
  courseId: unknown,
  certificateId: unknown,
  values: unknown,
): Promise<CertificateResult> {
  const tenantId = await managedPlatform();
  const ids = z.tuple([z.uuid(), z.uuid()]).safeParse([courseId, certificateId]);
  const input = REVOKE_INPUT.safeParse(values);
  if (!tenantId || !ids.success || !input.success) return UNEXPECTED;
  if (Object.keys(revokeErrors(input.data)).length > 0) return UNEXPECTED;
  const [course, id] = ids.data;
  const { reason, note } = input.data;
  return inCertificates(tenantId, async (context, events) => {
    await inCourse(context, course, id);
    await revokeCertificate(context, events, {
      certificateId: id,
      reason,
      note: reason === 'other' ? note : '',
    });
    return null;
  });
}
