import { getCourse } from '@openeduro/courses';
import { getEnrolment, hasCourseAccess, studentEnrolled } from '@openeduro/enrolments';
import { FUNNEL_RETRIES, itemReceived, type FunnelServices } from '@openeduro/funnels';
import { addTag, hasTag, isMailingConnected } from '@openeduro/mailing';
import { LIST_PAGE_SIZE_MAX, getPage, listPages } from '@openeduro/pages';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';
import {
  getProduct,
  hasProductAccess,
  productAccess,
  productAccessGranted,
} from '@openeduro/products';
import { catalogItems } from './catalog-list';
import { platformTimeZone } from './invoices';
import { marketingConsentAt } from './mailing';

// Funnels (ADR 0046) composed over the modules they ask: courses, products, pages, consents and mailing.

export const funnelServices = (events: EventBus): FunnelServices => ({
  events,
  hasItem: (context, userId, { kind, id }) =>
    kind === 'course'
      ? hasCourseAccess(context, userId, id)
      : hasProductAccess(context, id, userId),
  itemExists: async (context, { kind, id }) =>
    (kind === 'course' ? await getCourse(context, id) : await getProduct(context, id)) !== null,
  hasMarketingConsent: async (context, userId) =>
    (await marketingConsentAt(context, userId)) !== null,
  pageItem: async (context, pageId) => {
    const page = await getPage(context, pageId);
    return page?.published ? page.item : null;
  },
  timeZone: platformTimeZone,
  mailing: {
    connected: isMailingConnected,
    addTag: (context, request) => addTag(context, events, request),
    hasTag: (context, request) => hasTag(context, events, request),
  },
});

/** What a funnel's steps can name (ADR 0050). */
export interface FunnelChoices {
  /** Courses and products that are not archived, by title. */
  items: { kind: 'course' | 'product'; id: string; title: string }[];
  /** Pages that give or sell something, by name; only a published one can be used by a published funnel. */
  pages: { id: string; name: string; published: boolean }[];
  /** Whether tags can be added: a mailing service is connected. */
  mailing: boolean;
}

export async function funnelChoices(context: TenantContext): Promise<FunnelChoices> {
  const items = (await catalogItems(context)).map(({ kind, id, title }) => ({ kind, id, title }));
  const pages: FunnelChoices['pages'] = [];
  for (let page = 1, left = true; left; page += 1) {
    const found = await listPages(context, { page, pageSize: LIST_PAGE_SIZE_MAX });
    for (const { id, name, status, item } of found.pages) {
      if (item) pages.push({ id, name, published: status !== 'draft' });
    }
    left = page * LIST_PAGE_SIZE_MAX < found.total;
  }
  return { items, pages, mailing: await isMailingConnected(context) };
}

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
      'mailing',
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
