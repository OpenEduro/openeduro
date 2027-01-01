'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { checkCertificate, type Verified } from '../../../../lib/certificate-check';
import { VERIFICATIONS_PER_WINDOW, numberError } from '../../../../lib/certificate-forms';
import { clientOf, takeClaim } from '../../../../lib/claim-limit';
import { studentPlatform } from '../../../../lib/student-platform';

export type VerifyResult =
  { ok: true; found: Verified | null } | { ok: false; problem: 'limit' | 'unexpected' };

/** "Sprawdź" (mockup CertificateVerify): a certificate by its number, for anyone, so many an hour. */
export async function verifyNumberAction(number: unknown): Promise<VerifyResult> {
  const area = await studentPlatform();
  const typed = z.string().max(100).safeParse(number);
  if (area.closed || !typed.success || numberError(typed.data)) {
    return { ok: false, problem: 'unexpected' };
  }
  const client = clientOf((await headers()).get('x-forwarded-for'));
  if (!takeClaim(`certificate:${client}`, Date.now(), VERIFICATIONS_PER_WINDOW)) {
    return { ok: false, problem: 'limit' };
  }
  try {
    return { ok: true, found: await checkCertificate(area, { number: typed.data }) };
  } catch (error) {
    console.error(
      'Checking a certificate failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { ok: false, problem: 'unexpected' };
  }
}
