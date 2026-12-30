'use server';

import {
  deleteStudentAccount,
  requestAccountDeletion,
  type AccountDeletionRefusal,
} from '@openeduro/app';
import { passwordProblem } from '@openeduro/auth/rules';
import { headers } from 'next/headers';
import { getAuth } from '../../../../lib/auth';
import { getOrm } from '../../../../lib/db';
import { currentLearner } from '../../../../lib/learning';

/**
 * A first password for a student who signs in with links; Better Auth has no address for it, only this call. It refuses
 * an account that has one: changing it asks for the current password.
 */
export async function setPasswordAction(password: unknown): Promise<boolean> {
  const learner = await currentLearner();
  if (!learner || typeof password !== 'string' || passwordProblem(password)) return false;
  try {
    await getAuth().api.setPassword({
      headers: await headers(),
      body: { newPassword: password },
    });
    return true;
  } catch (error) {
    console.error('Setting a password failed:', error instanceof Error ? error.name : 'unknown');
    return false;
  }
}

type DeletionAnswer = { ok: true } | { ok: false; failure: AccountDeletionRefusal | 'unexpected' };

/** Runs a step of the deletion for the signed-in person of the platform the request came to. */
async function deletionStep(
  step: (
    services: Parameters<typeof requestAccountDeletion>[0],
    tenantId: string,
    userId: string,
  ) => Promise<AccountDeletionRefusal | null>,
): Promise<DeletionAnswer> {
  const learner = await currentLearner();
  if (!learner) return { ok: false, failure: 'unexpected' };
  try {
    const failure = await step(
      { auth: getAuth(), orm: await getOrm() },
      learner.area.platform.id,
      learner.user.id,
    );
    return failure ? { ok: false, failure } : { ok: true };
  } catch (error) {
    console.error('Deleting an account failed:', error instanceof Error ? error.name : 'unknown');
    return { ok: false, failure: 'unexpected' };
  }
}

/** Emails the link that confirms the deletion (ADR 0041). */
export async function requestDeletionAction(): Promise<DeletionAnswer> {
  return deletionStep(requestAccountDeletion);
}

export async function deleteAccountAction(token: unknown): Promise<DeletionAnswer> {
  if (typeof token !== 'string' || token.length > 100) return { ok: false, failure: 'bad-link' };
  return deletionStep((services, tenantId, userId) =>
    deleteStudentAccount(services, tenantId, userId, token),
  );
}
