import { orderView, type OrderHistoryEntry, type OrderView } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getSeller } from '@openeduro/organization';
import {
  Alert,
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
import { z } from 'zod';
import { getAuth } from '../../../../../../lib/auth';
import { getOrm } from '../../../../../../lib/db';
import { documentLink, documentRetry } from '../../../../../../lib/invoicing-forms';
import { ORDERS_PATH, STATUS_BADGES, methodKey } from '../../../../../../lib/order-forms';
import { PEOPLE_PATH } from '../../../../../../lib/people';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { formatMoney } from '../../../../../../lib/price-forms';
import { DocumentsTable, type DocumentRow } from '../../settings/payments/documents-list';
import { RefundDialog } from './refund-dialog';

type Params = Promise<{ orderId: string }>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.orders');
  return { title: t('title') };
}

const UUID = z.uuid();

/** The order with the names of who asked for its refunds and whether its seller pays VAT, or a 404. */
async function loadOrder(tenantId: string, orderId: string) {
  if (!UUID.safeParse(orderId).success) notFound();
  const loaded = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const view = await orderView(context, orderId);
    return view ? { view, seller: await getSeller(context) } : null;
  });
  if (!loaded) notFound();
  const requesters = [
    ...new Set(
      loaded.view.payments.refunds.flatMap((refund) =>
        refund.requestedBy && UUID.safeParse(refund.requestedBy).success
          ? [refund.requestedBy]
          : [],
      ),
    ),
  ];
  const people = await getAuth().studentsOf(tenantId, { userIds: requesters });
  return {
    ...loaded,
    names: new Map(people.map((person) => [person.userId, person.name])),
  };
}

const documentRows = (view: OrderView): DocumentRow[] =>
  view.documents.map((document) => ({
    id: document.id,
    kind: document.kind,
    provider: document.provider,
    providerAccount: document.providerAccount,
    status: document.status,
    number: document.number,
    link: documentLink(document.link),
    errorCode: document.errorCode,
    emailStatus: document.emailStatus,
    amount: document.amount,
    currency: document.currency,
    retry: documentRetry(document),
    order: {
      id: view.order.id,
      number: view.order.number,
      buyerName: view.order.buyer.name,
      buyerEmail: view.order.buyer.email,
    },
  }));

/**
 * Mockup OrderDetail (PLAN 3, ADR 0037): the order's details, its documents with "Pobierz fakturę" and "Ponów", its
 * history, and "Zwróć środki" with the refund dialog while something is left to refund. Owners and admins only.
 */
export default async function OrderDetailPage({ params }: { params: Params }) {
  const { tenantId, profile } = await requirePlatform();
  if (!(await getAuth().canManageOrganization(await headers()))) notFound();
  const { view, seller, names } = await loadOrder(tenantId, (await params).orderId);
  // Someone of the team, or a deleted account, has no student page.
  const student = await getAuth().studentOf(tenantId, view.order.buyer.userId);
  const buyerHref = student ? `${PEOPLE_PATH}/${student.userId}` : null;
  const t = await getTranslations('web.orders');
  const tInvoicing = await getTranslations('invoicing');
  const locale = await getLocale();
  const timeZone = platformTimeZone(profile);
  const { order, payments } = view;
  const money = (minor: number) => formatMoney(minor, order.currency, locale);
  const dateTime = (at: Date, style: 'full' | 'short' = 'full') =>
    new Intl.DateTimeFormat(locale, {
      ...(style === 'full'
        ? { dateStyle: 'short', timeStyle: 'short' }
        : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
      timeZone,
    }).format(at);
  const method = (value: string | null) => {
    const key = methodKey(value);
    return key === 'other' ? (value ?? '') : t(`methods.${key}`);
  };
  const invoice = view.documents.find(
    (document) => document.sequence === 0 && document.status === 'issued',
  );
  const invoiceLink = invoice ? documentLink(invoice.link) : null;
  const vatIncluded = seller?.vatStatus === 'active';
  const [firstCharge] = payments.charges;
  // What did not reach the buyer, until the creator refunds again after learning of it (ADR 0045).
  const failedRefund = Math.min(
    payments.refundable,
    payments.refunds
      .filter(
        ({ failedAt }) => failedAt && !payments.refunds.some((later) => later.createdAt > failedAt),
      )
      .reduce((total, { failed }) => total + failed, 0),
  );

  // Disputes at the buyer's bank that need the creator: what to answer, or what a lost one left to do (ADR 0048).
  const disputed = (['inquiry', 'open', 'lost'] as const).flatMap((state) => {
    const amount = payments.disputes
      .filter((dispute) => dispute.state === state)
      .reduce((total, dispute) => total + dispute.amount, 0);
    return amount > 0 ? [{ state, amount }] : [];
  });

  const historyText = (entry: OrderHistoryEntry): string => {
    switch (entry.kind) {
      case 'placed':
        return t('detail.entries.placed');
      case 'paid':
        return entry.method
          ? t('detail.entries.paid', { method: method(entry.method), amount: money(entry.amount) })
          : t('detail.entries.paidNoMethod', { amount: money(entry.amount) });
      case 'installment':
        return t('detail.entries.installment', {
          number: entry.number,
          amount: money(entry.amount),
        });
      case 'refund': {
        const { refund } = entry;
        const amount = money(refund.amount);
        const name = refund.requestedBy ? names.get(refund.requestedBy) : undefined;
        const main =
          refund.source === 'stripe' || !refund.reason
            ? t('detail.entries.refundStripe', { amount })
            : name
              ? t('detail.entries.refundBy', {
                  amount,
                  reason: t(`refund.reasons.${refund.reason}`),
                  name,
                })
              : t('detail.entries.refund', {
                  amount,
                  reason: t(`refund.reasons.${refund.reason}`),
                });
        return [
          main,
          refund.note ? t('detail.entries.refundNote', { note: refund.note }) : null,
          refund.closeAccess && refund.failed === 0 ? t('detail.accessClosed') : null,
          refund.failed > 0
            ? t('detail.entries.refundFailed', { amount: money(refund.failed) })
            : refund.confirmedAt
              ? null
              : t('detail.entries.refundWaiting'),
        ]
          .filter(Boolean)
          .join(' · ');
      }
      case 'dispute': {
        const { amount, state } = entry.dispute;
        return `${t('detail.entries.dispute', { amount: money(amount) })} · ${t(`detail.disputeStates.${state}`)}`;
      }
      case 'ended':
        return t(`detail.entries.${entry.status}`);
      case 'document': {
        const { document } = entry;
        const name = tInvoicing(`documents.kinds.${document.kind}`);
        const text =
          document.status === 'issued'
            ? t('detail.entries.documentIssued', { document: name, number: document.number ?? '' })
            : document.status === 'failed'
              ? t('detail.entries.documentFailed', { document: name })
              : t('detail.entries.documentPending', { document: name });
        return document.emailStatus === 'sent'
          ? `${text} · ${t('detail.entries.documentEmailed')}`
          : text;
      }
      case 'access-opened':
        return t('detail.entries.accessOpened', { title: entry.title });
      case 'access-closed':
        return t('detail.entries.accessClosed', { title: entry.title });
    }
  };

  const detail = (label: string, value: React.ReactNode) => (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
      <dt className="text-sm text-text-secondary sm:w-36 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{value}</dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('detail.breadcrumbs')}
          backLabel={t('detail.back')}
          items={[
            { label: t('title'), href: ORDERS_PATH },
            { label: t('detail.heading', { number: order.number }) },
          ]}
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tabular-nums">
              {t('detail.heading', { number: order.number })}
            </h1>
            <p className="text-text-secondary">
              {t('detail.subtitle', { buyer: order.buyer.name, date: dateTime(order.createdAt) })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {invoiceLink ? (
              <Button asChild variant="outline">
                <a href={invoiceLink} target="_blank" rel="noopener noreferrer">
                  {t('detail.invoice')}
                </a>
              </Button>
            ) : null}
            {payments.refundable > 0 ? (
              <RefundDialog
                orderId={order.id}
                number={order.number}
                total={order.total}
                refundable={payments.refundable}
                currency={order.currency}
                method={order.method ? method(order.method) : null}
                hasInvoice={view.documents.some((document) => document.sequence === 0)}
              />
            ) : null}
          </div>
        </div>
      </div>
      {failedRefund > 0 ? (
        <Alert tone="error">{t('detail.refundFailed', { amount: money(failedRefund) })}</Alert>
      ) : null}
      {disputed.map(({ state, amount }) => (
        <Alert key={state} tone="error">
          {t(`detail.disputes.${state}`, { amount: money(amount) })}
        </Alert>
      ))}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-6">
          <Card aria-labelledby="order-details">
            <CardHeader>
              <CardTitle id="order-details">{t('detail.details')}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3">
                {detail(
                  t('detail.buyer'),
                  <>
                    {buyerHref ? (
                      <Link
                        href={buyerHref}
                        className="text-primary underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {order.buyer.name}
                      </Link>
                    ) : (
                      order.buyer.name
                    )}
                    {` · ${order.buyer.email}`}
                  </>,
                )}
                {detail(t('detail.date'), dateTime(order.paidAt ?? order.createdAt))}
                {detail(
                  t('detail.items'),
                  <ul className="flex flex-col gap-0.5">
                    {order.items.map((item) => (
                      <li key={`${item.kind}:${item.refId}`}>
                        {item.title} · <span className="tabular-nums">{money(item.amount)}</span>
                      </li>
                    ))}
                    {order.couponCode ? (
                      <li className="text-text-secondary">
                        {t('detail.coupon', { code: order.couponCode })}
                      </li>
                    ) : null}
                  </ul>,
                )}
                {detail(
                  t('detail.amount'),
                  <span className="flex flex-col tabular-nums">
                    <span>
                      {vatIncluded
                        ? t('detail.amountVat', { amount: money(order.total) })
                        : money(order.total)}
                    </span>
                    {order.installments > 1 ? (
                      <span className="text-text-secondary">
                        {t('detail.installments', {
                          paid: order.paidInstallments,
                          count: order.installments,
                        })}
                      </span>
                    ) : null}
                    {order.refunded > 0 ? (
                      <span className="text-text-secondary">
                        {t('detail.refunded', { amount: money(order.refunded) })}
                      </span>
                    ) : null}
                  </span>,
                )}
                {detail(t('detail.method'), method(order.method))}
                {firstCharge
                  ? detail(
                      t('detail.payment'),
                      <span className="font-mono text-xs">{firstCharge.paymentIntentId}</span>,
                    )
                  : null}
                {detail(
                  t('detail.status'),
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant={STATUS_BADGES[order.status]}>
                      {t(`status.${order.status}`)}
                    </Badge>
                    {order.disputeLostAt ? (
                      <span className="text-text-secondary">{t('detail.disputeLost')}</span>
                    ) : null}
                    {order.accessClosed ? (
                      <span className="text-text-secondary">{t('detail.accessClosed')}</span>
                    ) : null}
                  </span>,
                )}
              </dl>
            </CardContent>
          </Card>
          <Card aria-labelledby="order-documents">
            <CardHeader>
              <CardTitle id="order-documents" tabIndex={-1} className="outline-none">
                {t('detail.documents')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {view.documents.length > 0 ? (
                <DocumentsTable
                  rows={documentRows(view)}
                  busy={false}
                  headingId="order-documents"
                  forOrder
                />
              ) : (
                <p className="text-sm text-text-secondary">{t('detail.noDocuments')}</p>
              )}
            </CardContent>
          </Card>
        </div>
        <Card aria-labelledby="order-history" className="self-start">
          <CardHeader>
            <CardTitle id="order-history">{t('detail.history')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-2 text-sm">
              {view.history.map((entry, index) => (
                <li key={index} className="flex gap-3">
                  <time
                    dateTime={entry.at.toISOString()}
                    className="shrink-0 text-text-secondary tabular-nums"
                  >
                    {dateTime(entry.at, 'short')}
                  </time>
                  <span className="min-w-0 break-words">{historyText(entry)}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
