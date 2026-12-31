'use server';

import { withTenant } from '@openeduro/db';
import {
  checkMailing,
  connectMailing,
  disconnectMailing,
  type MailingInput,
  type MailingList,
  type TenantTransactions,
} from '@openeduro/mailing';
import { MAILING_PROVIDERS } from '@openeduro/mailing/rules';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../../lib/bus';
import { getOrm } from '../../../../../../lib/db';
import { getMailingDeps } from '../../../../../../lib/mailing';
import {
  mailingErrors,
  mailingFailure,
  mailingPayload,
  mailingWebhookUrl,
  type MailingFailure,
} from '../../../../../../lib/mailing-forms';
import { managedPlatform } from '../../../../../../lib/platform';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';

// "Mailing" on "Integracje" (ADR 0048), for owners and admins. Server actions are public endpoints: anything of another
// shape gets the generic failure.
const VALUES = z.object({
  provider: z.enum(MAILING_PROVIDERS),
  apiKey: z.string().max(5_000),
  account: z.string().max(200),
  listId: z.string().max(64),
});

type Failed = { ok: false; failure: MailingFailure };
const UNEXPECTED: Failed = { ok: false, failure: { notice: 'unexpected' } };

/** The platform's transactions for its owners and admins, a new one each call; null for anyone else. */
async function managed(): Promise<{ tenantId: string; transactions: TenantTransactions } | null> {
  const tenantId = await managedPlatform();
  if (!tenantId) return null;
  const orm = await getOrm();
  return {
    tenantId,
    transactions: (work) => withTenant(orm, tenantId, (em) => work({ em, tenantId })),
  };
}

/** The error's class only: the input holds a key (invariant 11). */
function failed(what: string, error: unknown): Failed {
  const failure = mailingFailure(error);
  if ('notice' in failure) {
    console.error(`${what} failed:`, error instanceof Error ? error.name : 'unknown');
  }
  return { ok: false, failure };
}

function checkedInput(values: unknown, to: 'test' | 'connect'): { payload: MailingInput } | Failed {
  const input = VALUES.safeParse(values);
  const payload = input.success ? mailingPayload(input.data) : null;
  if (!input.success || !payload) return UNEXPECTED;
  const fields = mailingErrors(input.data, null, to);
  // The module knows whether a saved key stands in for a missing one.
  if (fields.apiKey === 'keyRequired') delete fields.apiKey;
  return Object.keys(fields).length > 0 ? { ok: false, failure: { fields } } : { payload };
}

/** "Testuj połączenie": how many people the service has, and its lists; nothing is saved. */
export async function testMailingAction(
  values: unknown,
): Promise<{ ok: true; subscribers: number; lists: MailingList[] } | Failed> {
  const platform = await managed();
  const checked = checkedInput(values, 'test');
  if (!platform) return UNEXPECTED;
  if ('failure' in checked) return checked;
  try {
    return {
      ok: true,
      ...(await checkMailing(platform.transactions, getMailingDeps(), checked.payload)),
    };
  } catch (error) {
    return failed('Testing the mailing service', error);
  }
}

export async function connectMailingAction(values: unknown): Promise<{ ok: true } | Failed> {
  const platform = await managed();
  const checked = checkedInput(values, 'connect');
  if (!platform) return UNEXPECTED;
  if ('failure' in checked) return checked;
  try {
    await connectMailing(platform.transactions, getMailingDeps(), await getBus(), {
      ...checked.payload,
      webhookUrl: mailingWebhookUrl(process.env.BETTER_AUTH_URL ?? '', platform.tenantId),
    });
  } catch (error) {
    return failed('Connecting the mailing service', error);
  }
  revalidatePath(INTEGRATIONS_SETTINGS_PATH);
  return { ok: true };
}

export async function disconnectMailingAction(): Promise<boolean> {
  const platform = await managed();
  if (!platform) return false;
  try {
    await disconnectMailing(platform.transactions, getMailingDeps());
  } catch (error) {
    failed('Disconnecting the mailing service', error);
    return false;
  }
  revalidatePath(INTEGRATIONS_SETTINGS_PATH);
  return true;
}
