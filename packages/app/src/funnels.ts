import { issuePersonalCoupon } from '@openeduro/coupons';
import { getCourse, getLesson, lessonTitles, type LessonTitle } from '@openeduro/courses';
import {
  EnrolmentError,
  enrolStudent,
  getEnrolment,
  learnedIn,
  lessonCompleted,
  ownsCourse,
  studentEnrolled,
} from '@openeduro/enrolments';
import {
  COUPON_CURRENCIES,
  FUNNEL_RETRIES,
  itemReceived,
  personChanged,
  type FunnelItem,
  type FunnelServices,
  type GivenCoupon,
} from '@openeduro/funnels';
import {
  COUPON_FIELDS,
  addTag,
  hasTag,
  isMailingConnected,
  removeTag,
  setContactFields,
} from '@openeduro/mailing';
import { getProfile } from '@openeduro/organization';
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
import { StudentAccessError, openAccess } from './student-access';

// Funnels (ADR 0046) composed over the modules they ask: courses, enrolments, products, coupons, pages, consents and
// mailing.

/** Opens the item for good, or a course to try until a date (ADR 0053). */
async function giveAccess(
  { em, tenantId }: TenantContext,
  events: EventBus,
  { userId, item, until }: { userId: string; item: FunnelItem; until: Date | null },
): Promise<void> {
  try {
    // A savepoint: a bundle refused half-way (one of its courses is full) opens nothing.
    await em.transactional(async (own) => {
      const context = { em: own as TenantContext['em'], tenantId };
      if (until && item.kind === 'course') {
        await enrolStudent(context, events, {
          courseId: item.id,
          userId,
          accessUntil: until,
          source: 'trial',
          welcome: true,
        });
      } else {
        const target = { kind: item.kind, refId: item.id };
        await openAccess(context, events, { userId, target, notify: true });
      }
    });
  } catch (error) {
    // They have access, or it cannot be given: the funnel goes on without it.
    if (!(error instanceof StudentAccessError || error instanceof EnrolmentError)) throw error;
  }
}

/** Gives the person their own code; whoever agreed to marketing also has it at the mailing service (ADR 0053). */
async function giveCoupon(
  context: TenantContext,
  events: EventBus,
  { userId, discount, value, currency, appliesTo, item, endsAt }: GivenCoupon & { userId: string },
): Promise<void> {
  const { code } = await issuePersonalCoupon(context, {
    userId,
    kind: discount,
    value,
    currency: discount === 'amount' ? currency : null,
    appliesTo,
    items: item ? [{ kind: item.kind, refId: item.id }] : [],
    endsAt,
  });
  if (!(await marketingConsentAt(context, userId))) return;
  const { locale } = await getProfile(context);
  const validUntil = new Intl.DateTimeFormat(locale ?? 'en', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: await platformTimeZone(context),
  }).format(endsAt);
  const fields = [
    { name: COUPON_FIELDS.code, value: code },
    { name: COUPON_FIELDS.validUntil, value: validUntil },
  ];
  await setContactFields(context, events, { userId, fields });
}

export const funnelServices = (events: EventBus): FunnelServices => ({
  events,
  hasItem: (context, userId, { kind, id }) =>
    kind === 'course' ? ownsCourse(context, userId, id) : hasProductAccess(context, id, userId),
  itemExists: async (context, { kind, id }) =>
    (kind === 'course' ? await getCourse(context, id) : await getProduct(context, id)) !== null,
  hasMarketingConsent: async (context, userId) =>
    (await marketingConsentAt(context, userId)) !== null,
  pageItem: async (context, pageId) => {
    const page = await getPage(context, pageId);
    return page?.published ? page.item : null;
  },
  learned: learnedIn,
  lessonExists: async (context, courseId, lessonId) =>
    (await getLesson(context, lessonId))?.courseId === courseId,
  giveAccess: (context, request) => giveAccess(context, events, request),
  giveCoupon: (context, request) => giveCoupon(context, events, request),
  timeZone: platformTimeZone,
  mailing: {
    connected: isMailingConnected,
    addTag: (context, request) => addTag(context, events, request),
    removeTag: (context, request) => removeTag(context, events, request),
    hasTag: (context, request) => hasTag(context, events, request),
  },
});

/** What a funnel's steps can name (ADR 0050). */
export interface FunnelChoices {
  /** Courses and products that are not archived, by title. */
  items: { kind: 'course' | 'product'; id: string; title: string }[];
  /** The lessons of the courses, in the order of their programs. */
  lessons: LessonTitle[];
  /** Pages that give or sell something, by name; only a published one can be used by a published funnel. */
  pages: { id: string; name: string; published: boolean }[];
  /** Whether tags can be added: a mailing service is connected. */
  mailing: boolean;
  /** What a coupon's amount starts in: the platform's currency. */
  currency: (typeof COUPON_CURRENCIES)[number];
}

export async function funnelChoices(context: TenantContext): Promise<FunnelChoices> {
  const items = (await catalogItems(context)).map(({ kind, id, title }) => ({ kind, id, title }));
  const lessons = await lessonTitles(context);
  const pages: FunnelChoices['pages'] = [];
  for (let page = 1, left = true; left; page += 1) {
    const found = await listPages(context, { page, pageSize: LIST_PAGE_SIZE_MAX });
    for (const { id, name, status, item } of found.pages) {
      if (item) pages.push({ id, name, published: status !== 'draft' });
    }
    left = page * LIST_PAGE_SIZE_MAX < found.total;
  }
  const profile = await getProfile(context);
  return {
    items,
    lessons,
    pages,
    mailing: await isMailingConnected(context),
    currency: COUPON_CURRENCIES.find((code) => code === profile?.currency) ?? 'PLN',
  };
}

/**
 * Tells the funnels who got a course or product, and who completed a lesson. The access modules announce every new
 * access, whichever way it came; what a purchase or a free claim opened is the person's own doing, the rest is the
 * creator's.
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
      'coupons',
      'courses',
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
          // Nobody has a course they only try (ADR 0053): buying it is told again.
          if (!enrolment || enrolment.source === 'trial') return;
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
        lessonCompleted,
        'job',
        async ({ enrolmentId }, context) => {
          const enrolment = await getEnrolment(context, enrolmentId);
          if (enrolment) await personChanged(context, await services(), enrolment.userId);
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
