import { marketingConsents } from '@openeduro/consents';
import { getCourse } from '@openeduro/courses';
import { getEnrolment, hasCourseAccess, studentEnrolled } from '@openeduro/enrolments';
import { FUNNEL_RETRIES, itemReceived, type FunnelServices } from '@openeduro/funnels';
import { getPage } from '@openeduro/pages';
import { getOrder } from '@openeduro/payments';
import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import {
  getProduct,
  hasProductAccess,
  productAccess,
  productAccessGranted,
} from '@openeduro/products';
import { platformTimeZone } from './invoices';

// Funnels (ADR 0046) composed over the modules they ask: courses, products, pages and consents.

/** Without `addTag` until the mailing integration: funnels with tags cannot be published yet. */
export const funnelServices = (events: EventBus): FunnelServices => ({
  events,
  hasItem: (context, userId, { kind, id }) =>
    kind === 'course'
      ? hasCourseAccess(context, userId, id)
      : hasProductAccess(context, id, userId),
  itemExists: async (context, { kind, id }) =>
    (kind === 'course' ? await getCourse(context, id) : await getProduct(context, id)) !== null,
  hasMarketingConsent: async (context, userId) => {
    const consent = (await marketingConsents(context, [userId])).get(userId);
    // One given with an order counts once the order is paid (ADR 0042).
    if (!consent?.orderId) return consent !== undefined;
    return Boolean((await getOrder(context, consent.orderId))?.paidAt);
  },
  pageItem: async (context, pageId) => {
    const page = await getPage(context, pageId);
    return page?.published ? page.item : null;
  },
  timeZone: platformTimeZone,
});

/**
 * Tells the funnels who got a course or product. The access modules announce every new access, whichever way it came;
 * what a purchase or a free claim opened is the person's own doing, the rest is the creator's.
 */
export function funnelEntryModule({
  services,
}: {
  services: () => Promise<FunnelServices>;
}): ModuleDefinition {
  return defineModule({
    id: 'funnel-entry',
    version: '1.0.0',
    dependsOn: [
      'consents',
      'enrolments',
      'funnels',
      'organization',
      'pages',
      'payments',
      'products',
    ],
    listens: [
      on(
        studentEnrolled,
        'job',
        async ({ enrolmentId }, context) => {
          const enrolment = await getEnrolment(context, enrolmentId);
          if (!enrolment) return;
          await itemReceived(context, await services(), {
            userId: enrolment.userId,
            item: { kind: 'course', id: enrolment.courseId },
            source: enrolment.source === 'manual' ? 'added' : 'own',
            // Announced only when access opens; an enrolment opened again keeps its first date.
            at: new Date(),
          });
        },
        FUNNEL_RETRIES,
      ),
      on(
        productAccessGranted,
        'job',
        async ({ accessId }, context) => {
          const access = await productAccess(context, accessId);
          if (!access) return;
          await itemReceived(context, await services(), {
            userId: access.userId,
            item: { kind: 'product', id: access.productId },
            source: access.source === 'manual' ? 'added' : 'own',
            // Announced again when its email is sent again.
            at: access.grantedAt,
          });
        },
        FUNNEL_RETRIES,
      ),
    ],
  });
}
