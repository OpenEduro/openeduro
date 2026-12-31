import type { Auth } from '@openeduro/auth';
import {
  marketingChanged,
  marketingConsents,
  marketingUserIds,
  withdrawMarketing,
} from '@openeduro/consents';
import { FUNNEL_RETRIES, personChanged, type FunnelServices } from '@openeduro/funnels';
import { contactChanged, tagsRead, type MailingServices } from '@openeduro/mailing';
import { getOrder, orderPaid } from '@openeduro/payments';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';

// The mailing service (ADR 0049) composed over the modules it asks: consents, payments and the students' accounts.

/** When the person gave the marketing consent that holds now; one given with an order counts once it is paid (ADR 0042). */
export async function marketingConsentAt(
  context: TenantContext,
  userId: string,
): Promise<Date | null> {
  const consent = (await marketingConsents(context, [userId])).get(userId);
  if (!consent) return null;
  if (consent.orderId && !(await getOrder(context, consent.orderId))?.paidAt) return null;
  return consent.givenAt;
}

export const mailingServices = (
  events: EventBus,
  auth: Pick<Auth, 'studentOf'>,
): MailingServices => ({
  events,
  person: async (context, userId) => {
    const student = await auth.studentOf(context.tenantId, userId);
    if (!student) return null;
    return {
      email: student.email,
      name: student.name,
      agreedAt: await marketingConsentAt(context, userId),
    };
  },
  agreedUserIds: marketingUserIds,
  withdrawConsent: (context, userId) => withdrawMarketing(context, events, userId),
});

/** Tells the mailing about consents, and the funnels about the tags it was told. */
export function mailingFeedModule({
  events,
  funnels,
}: {
  events: () => Promise<EventBus>;
  funnels: () => Promise<FunnelServices>;
}): ModuleDefinition {
  return defineModule({
    id: 'mailing-feed',
    version: '1.0.0',
    dependsOn: ['consents', 'funnels', 'mailing', 'payments'],
    listens: [
      on(marketingChanged, 'job', async ({ userId }, context) =>
        contactChanged(context, await events(), userId),
      ),
      on(orderPaid, 'job', async ({ orderId }, context) => {
        const order = await getOrder(context, orderId);
        if (!order) return;
        const { userId } = order.buyer;
        // Only a consent that waited for this order changes with it.
        const consent = (await marketingConsents(context, [userId])).get(userId);
        if (consent?.orderId === orderId) await contactChanged(context, await events(), userId);
      }),
      on(
        tagsRead,
        'job',
        async ({ userId }, context) => personChanged(context, await funnels(), userId),
        FUNNEL_RETRIES,
      ),
    ],
  });
}
