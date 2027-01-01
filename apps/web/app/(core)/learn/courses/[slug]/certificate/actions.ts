'use server';

import { claimCertificate } from '@openeduro/app';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { getBus } from '../../../../../../lib/bus';
import { wholeNameError } from '../../../../../../lib/certificate-forms';
import { getOrm } from '../../../../../../lib/db';
import { currentLearner } from '../../../../../../lib/learning';

/** The name for a certificate that waits for it (D3); answers with the certificate, or null when it failed. */
export async function claimCertificateAction(
  courseId: unknown,
  name: unknown,
): Promise<string | null> {
  const learner = await currentLearner();
  const input = z.tuple([z.uuid(), z.string()]).safeParse([courseId, name]);
  if (!learner || learner.preview || !input.success) return null;
  const [course, typed] = input.data;
  if (wholeNameError(typed, learner.user.email)) return null;
  try {
    const certificate = await claimCertificate(
      { auth: getAuth(), orm: await getOrm(), events: await getBus() },
      learner.area.platform.id,
      { courseId: course, userId: learner.user.id, name: typed },
    );
    revalidatePath('/learn', 'layout');
    return certificate.id;
  } catch (error) {
    console.error(
      'Claiming a certificate failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}
