import { PURCHASES_PAGE_SIZE, studentPurchases, type Purchase } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { installmentDue } from '@openeduro/payments';
import { Alert, Badge, Button, EmptyState, Input, Link } from '@openeduro/ui';
import { Receipt } from 'lucide-react';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { pageCount, searchTerm } from '../../../../lib/course-forms';
import { getOrm } from '../../../../lib/db';
import { learnerVisit } from '../../../../lib/learning';
import { STATUS_BADGES } from '../../../../lib/order-forms';
import { formatMoney } from '../../../../lib/price-forms';
import { publicSeller } from '../../../../lib/public-frame';
import { STORE_PATH } from '../../../../lib/store-seo';
import { firstParam, type SearchParams } from '../../(auth)/auth-page';
import { PlatformClosed, PlatformNoAccess } from '../platform-frame';
import { StudentShell } from '../student-shell';
import { PayInstallmentButton } from './pay-installment-button';

const PATH = '/learn/purchases';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.purchases');
  return { title: t('title') };
}

const href = (query: string, page: number) => {
  const params = new URLSearchParams({
    ...(query ? { q: query } : {}),
    ...(page > 1 ? { page: String(page) } : {}),
  }).toString();
  return params ? `${PATH}?${params}` : PATH;
};

/**
 * Mockup StudentPurchases (PLAN 3, ADR 0041): the student's own orders with their documents, and what is left of an
 * installment plan, with the way to pay an overdue one. The search and the pages are plain addresses.
 */
export default async function PurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  const visit = await learnerVisit(PATH);
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { area, user } = visit.learner;
  const params = await searchParams;
  const query = searchTerm(firstParam(params.q) ?? '');
  const asked = Number(firstParam(params.page));
  const tenantId = area.platform.id;
  const { purchases, total, page } = await withTenant(await getOrm(), tenantId, (em) =>
    studentPurchases({ em, tenantId }, user.id, {
      query,
      page: Number.isSafeInteger(asked) && asked > 0 ? asked : 1,
    }),
  );
  const seller = await publicSeller(tenantId);
  const t = await getTranslations('web.learn.purchases');
  const pages = pageCount(total, PURCHASES_PAGE_SIZE);
  return (
    <StudentShell area={area} user={user} section="purchases">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-text-secondary">
          {t('seller', { seller: seller?.name ?? area.platform.name })}
        </p>
      </div>
      {total === 0 && !query ? (
        <EmptyState
          icon={<Receipt />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={
            <Button asChild variant="outline">
              <Link href={STORE_PATH}>{t('seeStore')}</Link>
            </Button>
          }
        />
      ) : (
        <>
          <form role="search" action={PATH} className="flex flex-wrap gap-2">
            <Input
              type="search"
              name="q"
              key={query}
              defaultValue={query}
              aria-label={t('search')}
              placeholder={t('search')}
              className="w-full max-w-80"
            />
            <Button type="submit" variant="outline">
              {t('searchSubmit')}
            </Button>
          </form>
          {purchases.length === 0 ? (
            <div role="status" className="flex flex-col items-center gap-2 py-10 text-center">
              <strong>{t('noResults', { query })}</strong>
              <span className="text-text-secondary">{t('noResultsHint')}</span>
              <Button asChild variant="outline" size="sm">
                <Link href={PATH}>{t('clearSearch')}</Link>
              </Button>
            </div>
          ) : (
            <ul className="flex flex-col gap-4">
              {purchases.map((purchase) => (
                <li key={purchase.order.id}>
                  <PurchaseCard purchase={purchase} timeZone={area.timeZone} />
                </li>
              ))}
            </ul>
          )}
          {pages > 1 ? (
            <nav aria-label={t('pages')} className="flex items-center justify-center gap-4">
              {page > 1 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={href(query, page - 1)}>{t('previous')}</Link>
                </Button>
              ) : null}
              <span className="text-sm text-text-secondary">{t('page', { page, pages })}</span>
              {page < pages ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={href(query, page + 1)}>{t('next')}</Link>
                </Button>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </StudentShell>
  );
}

async function PurchaseCard({ purchase, timeZone }: { purchase: Purchase; timeZone: string }) {
  const { order, documents, suspendedAt } = purchase;
  const t = await getTranslations('web.learn.purchases');
  const locale = await getLocale();
  const format = await getFormatter();
  const money = (amount: number) => formatMoney(amount, order.currency, locale);
  const day = (date: Date) => format.dateTime(date, { dateStyle: 'long', timeZone });
  const running =
    order.installments > order.paidInstallments &&
    (order.status === 'paid' || order.status === 'partially-refunded');
  const next =
    running && order.paidAt && !order.overdueSince
      ? installmentDue(order.paidAt, order.paidInstallments)
      : null;
  const heading = `order-${order.id}`;
  return (
    <article
      aria-labelledby={heading}
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h2 id={heading} className="font-medium text-pretty">
            {order.items.map((item) => item.title).join(', ')}
          </h2>
          <p className="text-sm text-text-secondary">
            {t('order', { number: order.number, date: day(order.paidAt ?? order.createdAt) })}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <strong className="tabular-nums">{money(order.total)}</strong>
          <Badge variant={STATUS_BADGES[order.status]}>{t(`status.${order.status}`)}</Badge>
        </div>
      </div>
      {order.refunded > 0 ? (
        <p className="text-sm">{t('refunded', { amount: money(order.refunded) })}</p>
      ) : null}
      {order.installments > 1 ? (
        <p className="text-sm text-text-secondary">
          {t('installments', { paid: order.paidInstallments, count: order.installments })}
          {next ? ` · ${t('nextInstallment', { date: day(next) })}` : null}
        </p>
      ) : null}
      {suspendedAt && running ? (
        <Alert tone="error">
          <div className="flex flex-col items-start gap-3">
            <p>
              {suspendedAt > new Date() ? t('overdue', { date: day(suspendedAt) }) : t('suspended')}
            </p>
            <PayInstallmentButton orderId={order.id} number={order.number} />
          </div>
        </Alert>
      ) : null}
      {documents.length > 0 ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {documents.map((document, index) => {
            const label = t(`documents.${document.kind}`, { number: document.number ?? '' });
            return (
              <li key={index}>
                {document.link ? (
                  <a
                    href={document.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {label}
                    <span className="sr-only"> {t('newTab')}</span>
                  </a>
                ) : (
                  <span className="text-text-secondary">
                    {label} · {t('documentByEmail')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}
