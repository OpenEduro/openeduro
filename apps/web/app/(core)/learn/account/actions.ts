'use server';

import {
  deleteStudentAccount,
  requestAccountDeletion,
  type AccountDeletionRefusal,
} from '@openeduro/app';
import { passwordProblem } from '@openeduro/auth/rules';
import { recordConsents, withdrawMarketing } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../lib/auth';
import { getBus } from '../../../../lib/bus';
import { getOrm } from '../../../../lib/db';
import { currentLearner } from '../../../../lib/learning';
import { tickedTexts } from '../../../../lib/legal';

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

/** "Nowości i oferty": the person gives or withdraws their marketing consent (ADR 0042), the team too: they may buy as well. */
export async function setMarketingAction(given: unknown): Promise<boolean> {
  const learner = await currentLearner();
  if (!learner || typeof given !== 'boolean') return false;
  const { platform } = learner.area;
  const userId = learner.user.id;
  try {
    const { marketing } = await tickedTexts(
      { terms: false, waiver: false, marketing: given },
      [],
      platform.name,
    );
    const locale = await getLocale();
    const bus = await getBus();
    await withTenant(await getOrm(), platform.id, async (em) => {
      const context = { em, tenantId: platform.id };
      if (!marketing) return withdrawMarketing(context, bus, userId);
      return recordConsents(context, bus, {
        userId,
        locale,
        source: 'account',
        consents: [{ kind: 'marketing', text: marketing }],
      });
    });
    return true;
  } catch (error) {
    console.error('Saving a consent failed:', error instanceof Error ? error.name : 'unknown');
    return false;
  }
}

type DeletionAnswer = { ok: true } | { ok: false; failure: AccountDeletionRefusal | 'unexpected' };

/** Runs a step of the deletion for the signed-in person of the platform the request came to. */
async function deletionStep(
  step: (
    services: Parameters<typeof deleteStudentAccount>[0],
    tenantId: string,
    userId: string,
  ) => Promise<AccountDeletionRefusal | null>,
): Promise<DeletionAnswer> {
  const learner = await currentLearner();
  if (!learner) return { ok: false, failure: 'unexpected' };
  try {
    const failure = await step(
      { auth: getAuth(), orm: await getOrm(), events: await getBus() },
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
