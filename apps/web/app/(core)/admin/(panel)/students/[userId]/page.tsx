import { studentView } from '@openeduro/app';
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Link,
} from '@openeduro/ui';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { accessOptions } from '../../../../../../lib/access-options';
import { getAuth } from '../../../../../../lib/auth';
import { getOrm } from '../../../../../../lib/db';
import { ORDERS_PATH, STATUS_BADGES } from '../../../../../../lib/order-forms';
import { PEOPLE_PATH } from '../../../../../../lib/people';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { formatMoney } from '../../../../../../lib/price-forms';
import { AccessList, GrantAccess } from './access';
import { NotesForm } from './notes-form';
import { StudentMeetings } from './student-meetings';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.people');
  return { title: t('title') };
}

/**
 * Mockup StudentDetail (PLAN 3, ADR 0038): the person, their accesses with "Odbierz" and "Przyznaj dostęp", their
 * orders, and the creator's tags and private note. Owners and admins only; anyone but the platform's student is a 404.
 */
export default async function StudentPage({ params }: { params: Promise<{ userId: string }> }) {
  const { tenantId, profile } = await requirePlatform();
  const auth = getAuth();
  if (!(await auth.canManageOrganization(await headers()))) notFound();
  const now = new Date();
  const student = await studentView(
    { auth, orm: await getOrm() },
    tenantId,
    (await params).userId,
    now,
  );
  if (!student) notFound();
  const t = await getTranslations('web.people');
  const tOrders = await getTranslations('web.orders');
  const locale = await getLocale();
  const timeZone = platformTimeZone(profile);
  const day = (at: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone }).format(at);
  const dayAndTime = (at: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(
      at,
    );
  const lasting = student.accesses.filter((access) => access.lasts).length;
  const spent = student.spent.map((each) => formatMoney(each.amount, each.currency, locale));

  const detail = (label: string, value: React.ReactNode) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-sm text-text-secondary">{label}</dt>
      <dd className="text-sm break-words tabular-nums">{value}</dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('detail.breadcrumbs')}
          backLabel={t('detail.back')}
          items={[{ label: t('title'), href: PEOPLE_PATH }, { label: student.name }]}
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-2xl font-semibold break-words">{student.name}</h1>
            <p className="text-text-secondary">
              {t('detail.subtitle', {
                status: t(student.active ? 'status.active' : 'status.inactive'),
                count: lasting,
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <a href={`mailto:${encodeURIComponent(student.email).replace('%40', '@')}`}>
                {t('detail.mail')}
              </a>
            </Button>
            <GrantAccess userId={student.userId} options={await accessOptions(tenantId)} />
          </div>
        </div>
      </div>
      <Card aria-labelledby="student-details">
        <CardHeader>
          <CardTitle id="student-details">{t('detail.details')}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {detail(t('detail.email'), student.email)}
            {detail(t('detail.since'), day(student.joinedAt))}
            {detail(
              t('detail.spent'),
              spent.length > 0 ? spent.join(' + ') : t('detail.nothingSpent'),
            )}
            {detail(
              t('detail.lastSeen'),
              student.lastSeen ? dayAndTime(student.lastSeen) : t('seen.never'),
            )}
            {detail(
              t('detail.marketing'),
              student.marketingSince
                ? t('detail.marketingSince', { date: day(student.marketingSince) })
                : t('detail.noMarketing'),
            )}
          </dl>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card aria-labelledby="student-accesses">
            <CardHeader>
              <CardTitle id="student-accesses" tabIndex={-1} className="outline-none">
                {t('detail.accesses', { count: lasting })}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <AccessList
                userId={student.userId}
                headingId="student-accesses"
                rows={student.accesses.map((access) => ({
                  kind: access.kind,
                  id: access.refId,
                  title: access.title,
                  progress: access.progress,
                  lasts: access.lasts,
                  revocable: access.revocable,
                  until: access.accessUntil ? day(access.accessUntil) : null,
                }))}
              />
            </CardContent>
          </Card>
          <Card aria-labelledby="student-orders">
            <CardHeader>
              <CardTitle id="student-orders">
                {t('detail.orders', { count: student.orderTotal })}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {student.orders.length === 0 ? (
                <p className="text-sm text-text-secondary">{t('detail.noOrders')}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {student.orders.map((order) => (
                    <li
                      key={order.id}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm first:pt-0 last:pb-0"
                    >
                      <Link
                        href={`${ORDERS_PATH}/${order.id}`}
                        aria-label={tOrders('list.open', { number: order.number })}
                        className="font-semibold text-primary tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {tOrders('number', { number: order.number })}
                      </Link>
                      <span className="min-w-0 flex-1 basis-40 break-words">
                        {order.items.map((item) => item.title).join(', ')}
                      </span>
                      <span className="tabular-nums">
                        {formatMoney(order.total, order.currency, locale)}
                      </span>
                      <Badge variant={STATUS_BADGES[order.status]}>
                        {tOrders(`status.${order.status}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              {student.orderTotal > student.orders.length ? (
                <p className="pt-3 text-sm text-text-secondary">
                  {t('detail.allOrders', { shown: student.orders.length })}
                </p>
              ) : null}
            </CardContent>
          </Card>
          <StudentMeetings tenantId={tenantId} userId={student.userId} timeZone={timeZone} />
        </div>
        <NotesForm userId={student.userId} tags={student.tags} note={student.note} />
      </div>
    </div>
  );
}
