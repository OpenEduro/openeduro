import { getCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { checkoutOrder, confirmCheckout, type OrderDetail } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import { Button, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { STUDENT_BOOKINGS_PATH } from '../../../../lib/booking-forms';
import { getBus } from '../../../../lib/bus';
import { getOrm } from '../../../../lib/db';
import { getPaymentDeps } from '../../../../lib/payments';
import { studentPlatform } from '../../../../lib/student-platform';
import { STUDENT_AREA_PATH } from '../../../../lib/platform';
import { ClearCart } from './clear-cart';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.thankYou');
  return { title: t('title') };
}

type Search = Promise<Record<string, string | string[] | undefined>>;

/** The items of an order; courses with their addresses in the student area. */
async function orderCourses(context: TenantContext, order: OrderDetail) {
  const courses: { id: string; kind: string; title: string; slug: string | null }[] = [];
  // One query after another: they share the transaction's connection.
  for (const item of order.items) {
    const course = item.kind === 'course' ? await getCourse(context, item.refId) : null;
    courses.push({
      id: item.refId,
      kind: item.kind,
      title: item.title,
      slug: course?.slug ?? null,
    });
  }
  return courses;
}

/**
 * Mockup ThankYou (PLAN 3, ADR 0030): where Stripe sends the buyer back, with the checkout session in the address.
 * The order is confirmed now if Stripe says it is paid (without waiting for Stripe's event), so the course opens at
 * once; the welcome email brings the sign-in link. Setting a password here waits: the buyer is not signed in.
 */
export default async function ThankYouPage({ searchParams }: { searchParams: Search }) {
  const area = await studentPlatform();
  const query = (await searchParams).session_id;
  const sessionId = Array.isArray(query) ? query[0] : query;
  if (!sessionId) notFound();
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const bus = await getBus();
  await withTenant(orm, tenantId, (em) =>
    confirmCheckout({ em, tenantId }, getPaymentDeps(), bus, sessionId),
  ).catch((error: unknown) => {
    // Stripe's event confirms the order later; the page shows it as pending until then.
    console.error('Confirming a checkout failed:', error instanceof Error ? error.name : 'unknown');
  });
  const view = await withTenant(orm, tenantId, async (em) => {
    const order = await checkoutOrder({ em, tenantId }, sessionId);
    return order ? { order, courses: await orderCourses({ em, tenantId }, order) } : null;
  });
  if (!view) notFound();
  const { order, courses } = view;
  const t = await getTranslations('web.thankYou');
  const paid = order.status === 'paid' || order.status === 'partially-refunded';
  const firstName = order.buyer.name.trim().split(/\s+/)[0] ?? '';
  const course = courses.find((item) => item.kind === 'course');
  // A meeting is an order of its own, apart from the cart (ADR 0058).
  const meeting = courses.some((item) => item.kind === 'booking');
  return (
    <section
      aria-labelledby="thank-you-title"
      className="mx-auto flex w-full max-w-150 flex-col gap-5 rounded-xl border border-border bg-surface p-6 sm:p-8"
    >
      <h1 id="thank-you-title" className="text-2xl font-semibold">
        {paid ? t('heading', { name: firstName }) : t('pendingHeading')}
      </h1>
      <p role="status">
        {paid
          ? t(meeting ? 'paidMeeting' : 'paid', { number: order.number, email: order.buyer.email })
          : order.status === 'pending'
            ? t('pending', { number: order.number })
            : t('notPaid', { number: order.number })}
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {courses.map((item) => (
          <li key={item.id}>
            {t(
              item.kind === 'course'
                ? 'courseItem'
                : item.kind === 'booking'
                  ? 'meetingItem'
                  : 'productItem',
              { title: item.title },
            )}
          </li>
        ))}
      </ul>
      {paid && !meeting ? <ClearCart /> : null}
      {paid && course?.slug ? (
        <Button asChild className="self-start">
          <Link href={`${STUDENT_AREA_PATH}/courses/${course.slug}`}>{t('toCourse')}</Link>
        </Button>
      ) : null}
      {paid && meeting ? (
        <Button asChild className="self-start">
          <Link href={STUDENT_BOOKINGS_PATH}>{t('toMeetings')}</Link>
        </Button>
      ) : null}
      {paid && courses.some((item) => item.kind === 'product') ? (
        <Button asChild variant={course?.slug ? 'outline' : 'primary'} className="self-start">
          <Link href={STUDENT_AREA_PATH}>{t('toProducts')}</Link>
        </Button>
      ) : null}
      {order.status === 'pending' ? (
        <Button asChild variant="outline" className="self-start">
          <Link href={`/thank-you?session_id=${encodeURIComponent(sessionId)}`}>
            {t('refresh')}
          </Link>
        </Button>
      ) : null}
      <p className="text-sm text-text-secondary">{t('signIn')}</p>
    </section>
  );
}
