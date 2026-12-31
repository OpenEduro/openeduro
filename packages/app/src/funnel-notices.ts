import type { Auth } from '@openeduro/auth';
import { withdrawMarketing } from '@openeduro/consents';
import { getCourse } from '@openeduro/courses';
import { noticeEmail, teamAlertsEmail } from '@openeduro/email';
import { studentCourses } from '@openeduro/enrolments';
import {
  FUNNEL_RETRIES,
  alertsDue,
  emailedNotice,
  noticeEmailDue,
  personalText,
  sendAlerts,
  studentNotices,
  type Notice,
  type NoticeLink,
} from '@openeduro/funnels';
import { getPage } from '@openeduro/pages';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';
import { getProduct, hasProductAccess } from '@openeduro/products';
import { itemKey, itemPagePaths } from './item-pages';
import { marketingConsentAt } from './mailing';
import { studentBrand } from './student-brand';
import { courseOffer, productOffer } from './storefront';

// What funnels tell people and the team (ADR 0054), composed over the modules a notice can lead to.

/** Where the student area is, and what a person has there. */
const STUDENT_AREA = '/learn';
/** Where an email's link takes the person off; the same address posts for mail clients under `/learn/api`. */
const unsubscribePath = (noticeId: string) => `/learn/unsubscribe?${query(noticeId)}`;
const unsubscribeApiPath = (noticeId: string) => `/learn/api/unsubscribe?${query(noticeId)}`;
const query = (noticeId: string) => new URLSearchParams({ notice: noticeId }).toString();

/**
 * Where a notice's button leads this person: to what is theirs in the student area, else to where it is sold; null when
 * there is nothing to see (any more), and then the button is left out.
 */
async function linkPath(
  context: TenantContext,
  userId: string,
  { kind, id }: NoticeLink,
): Promise<string | null> {
  if (kind === 'page') {
    const page = await getPage(context, id);
    return page?.published ? page.path : null;
  }
  if (kind === 'course') {
    const course = await getCourse(context, id);
    if (!course) return null;
    const mine = (await studentCourses(context, userId)).some(
      ({ courseId, hasAccess }) => courseId === id && hasAccess,
    );
    if (mine && course.status === 'published') return `${STUDENT_AREA}/courses/${course.slug}`;
    const offer = await courseOffer(context, course);
    return offer.price ? await soldAt(context, 'course', id, offer.path) : null;
  }
  if (await hasProductAccess(context, id, userId)) return STUDENT_AREA;
  const product = await getProduct(context, id);
  const offer = product && (await productOffer(context, product, new Date()));
  return offer?.price ? soldAt(context, 'product', id, offer.path) : null;
}

/** The item's own sales page, or its page in the catalogue. */
const soldAt = async (
  context: TenantContext,
  kind: 'course' | 'product',
  id: string,
  path: string,
): Promise<string> => (await itemPagePaths(context)).get(itemKey(kind, id)) ?? path;

const buttonOf = async (context: TenantContext, { userId, link, button }: Notice) => {
  const path = link && (await linkPath(context, userId, link));
  return path ? { label: button, path } : null;
};

/** A notice as the student's home shows it. */
export interface StudentNotice {
  id: string;
  title: string;
  text: string;
  button: { label: string; path: string } | null;
}

/** What funnels told the person and they have not put away, with their first name in it. */
export async function noticesFor(
  context: TenantContext,
  { userId, name }: { userId: string; name: string },
): Promise<StudentNotice[]> {
  const shown: StudentNotice[] = [];
  for (const notice of await studentNotices(context, userId)) {
    shown.push({
      id: notice.id,
      title: personalText(notice.title, name),
      text: personalText(notice.text, name),
      button: await buttonOf(context, notice),
    });
  }
  return shown;
}

/**
 * Withdraws the marketing consent of whoever an emailed notice was for. The notice's random id is the permission: only
 * their email has it, and it does nothing else. False for a link of no notice.
 */
export async function unsubscribeByNotice(
  context: TenantContext,
  events: EventBus,
  noticeId: string,
): Promise<boolean> {
  const notice = await emailedNotice(context, noticeId);
  if (!notice) return false;
  await withdrawMarketing(context, events, notice.userId);
  return true;
}

export type NoticeAuth = Pick<Auth, 'sendToStudent' | 'sendToTeam' | 'studentsOf'>;

/** Sends what the funnels' steps wrote down: a person's notice, and the team's alerts together. */
export function funnelNoticeModule({
  auth,
  events,
}: {
  auth: () => NoticeAuth;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  return defineModule({
    id: 'funnel-notice',
    version: '1.0.0',
    dependsOn: [
      'consents',
      'courses',
      'enrolments',
      'funnels',
      'organization',
      'pages',
      'payments',
      'products',
    ],
    listens: [
      on(
        noticeEmailDue,
        'job',
        async ({ noticeId }, context) => {
          const notice = await emailedNotice(context, noticeId);
          // Asked again: they may have withdrawn the consent, or deleted the account, since the step.
          if (!notice || !(await marketingConsentAt(context, notice.userId))) return;
          const button = await buttonOf(context, notice);
          await auth().sendToStudent({
            organizationId: context.tenantId,
            userId: notice.userId,
            brand: await studentBrand(context),
            build: ({ origin, name, ...recipient }) =>
              noticeEmail({
                ...recipient,
                title: personalText(notice.title, name),
                text: personalText(notice.text, name),
                button: button && { label: button.label, url: `${origin}${button.path}` },
                unsubscribePage: `${origin}${unsubscribePath(notice.id)}`,
                unsubscribeUrl: `${origin}${unsubscribeApiPath(notice.id)}`,
              }),
          });
        },
        FUNNEL_RETRIES,
      ),
      on(
        alertsDue,
        'job',
        async (_payload, context) =>
          sendAlerts(context, await events(), async (alerts) => {
            const userIds = alerts.map(({ userId }) => userId);
            const people = await auth().studentsOf(context.tenantId, {
              userIds: [...new Set(userIds)],
            });
            const names = new Map(people.map(({ userId, name }) => [userId, name]));
            await auth().sendToTeam({
              organizationId: context.tenantId,
              build: ({ origin, ...recipient }) =>
                teamAlertsEmail({
                  ...recipient,
                  alerts: alerts.map(({ userId, text }) => {
                    const name = names.get(userId);
                    return {
                      text,
                      person:
                        name === undefined
                          ? null
                          : { name, url: `${origin}/admin/students/${userId}` },
                    };
                  }),
                }),
            });
          }),
        FUNNEL_RETRIES,
      ),
    ],
  });
}
