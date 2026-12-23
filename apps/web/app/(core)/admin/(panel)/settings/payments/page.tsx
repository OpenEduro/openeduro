import { invoiceDocuments, sellerSalesRecord } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getInvoicingSettings } from '@openeduro/invoicing';
import { getSeller } from '@openeduro/organization';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import {
  DOCUMENTS_PAGE_SIZE,
  documentLink,
  documentRetry,
  documentsView,
  monthToDate,
  parseQuarter,
  quarterOf,
  recentQuarters,
  type InvoiceDataValues,
  type Quarter,
  type SalesRecordView,
} from '../../../../../../lib/invoicing-forms';
import { paymentNoticeOf, stripeWebhookUrl } from '../../../../../../lib/payment-forms';
import { currentPaymentSettings, getPaymentDeps } from '../../../../../../lib/payments';
import { platformTimeZone, requirePlatform } from '../../../../../../lib/platform';
import { ConnectStripeForm, StripeStatus } from '../../../payments-ui';
import { DocumentsList, type DocumentRow } from './documents-list';
import { InvoiceDataForm } from './invoice-data-form';
import { InvoicingService } from './invoicing-service';
import { PaidOrdersExport } from './paid-orders-export';
import { SalesRecord } from './sales-record';
import { StripeKeysForm } from './stripe-keys-form';
import { VatRates } from './vat-rates';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.payments');
  return { title: t('title') };
}

/** Quarters the sales record's picker offers. */
const RECORD_QUARTERS = 8;

type SearchParams = Record<string, string | string[] | undefined>;

/** The documents list's page, in a transaction of its own: when it cannot be read, the rest of the page still opens. */
async function documentRows(
  tenantId: string,
  view: ReturnType<typeof documentsView>,
): Promise<{ rows: DocumentRow[] | null; total: number }> {
  try {
    const { documents, total } = await withTenant(await getOrm(), tenantId, (em) =>
      invoiceDocuments(
        { em, tenantId },
        {
          page: view.page,
          pageSize: DOCUMENTS_PAGE_SIZE,
          ...(view.status ? { status: view.status } : {}),
        },
      ),
    );
    const rows = documents.map((document) => ({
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
      order: document.order,
    }));
    return { rows, total };
  } catch (error) {
    console.error('Reading the documents failed:', error instanceof Error ? error.name : 'unknown');
    return { rows: null, total: 0 };
  }
}

/**
 * The sales record, kept by a seller outside VAT registration only (null for any other: the composition decides), in a
 * transaction of its own: when it cannot be read, the rest of the page still opens and the section says so.
 */
async function salesRecordOf(
  tenantId: string,
  quarter: Quarter,
): Promise<SalesRecordView | null | 'error'> {
  try {
    return await withTenant(await getOrm(), tenantId, (em) =>
      sellerSalesRecord({ em, tenantId }, quarter),
    );
  } catch (error) {
    console.error(
      'Reading the sales record failed:',
      error instanceof Error ? error.name : 'unknown',
    );
    return 'error';
  }
}

/** The query of the page's address, for the sections that change some of its parameters. */
function queryOf(params: SearchParams): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (typeof value === 'string') query.set(name, value);
  }
  return query.toString();
}

/**
 * Mockup `SettingsPayments` "Płatności i faktury" (PLAN 3, ADR 0030 and 0033): the platform's Stripe account, linked
 * through the installation's Connect platform or its own keys; then invoicing: the invoice data with the default VAT
 * rate, the VAT rates, the invoicing service that issues the documents, the documents (each linked to its order, ADR 0037), the
 * CSV of paid orders and, for an unregistered seller, the sales record. Changes are for owners and admins (their
 * actions check).
 */
export default async function PaymentSettingsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { tenantId, profile } = await requirePlatform();
  const t = await getTranslations('web.settings.payments');
  const tInvoicing = await getTranslations('web.settings.invoicing');
  const params = await searchParams;
  const deps = getPaymentDeps();
  const orm = await getOrm();
  const timeZone = platformTimeZone(profile);
  const now = new Date();
  const thisQuarter = quarterOf(now, timeZone);
  const picked = parseQuarter(params.quarter) ?? thisQuarter;
  const documentsState = documentsView(params);
  // Independent reads, each in its own transaction; the documents and the sales record fail on their own.
  const [settings, invoicing, documents, record] = await Promise.all([
    withTenant(orm, tenantId, (em) => currentPaymentSettings({ em, tenantId })),
    withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      return { seller: await getSeller(context), settings: await getInvoicingSettings(context) };
    }),
    documentRows(tenantId, documentsState),
    salesRecordOf(tenantId, picked),
  ]);
  const notice = paymentNoticeOf(params.notice);
  const view = { ...settings, connect: deps.connect };
  const ownKeys = settings.mode === 'keys' || (!deps.connect && settings.mode === null);
  const { seller, settings: invoicingSettings } = invoicing;
  const invoiceData: InvoiceDataValues = {
    seller: {
      kind: seller?.kind ?? 'sole_trader',
      name: seller?.name ?? '',
      taxId: seller?.taxId ?? '',
      // A private seller's "exempt" is implied, not chosen: switching to a business asks again.
      vatStatus: seller && seller.kind !== 'private' ? seller.vatStatus : '',
      street: seller?.street ?? '',
      postalCode: seller?.postalCode ?? '',
      city: seller?.city ?? '',
    },
    exemptionBasis: invoicingSettings.exemptionBasis ?? '',
    defaultRate: invoicingSettings.defaultRate,
  };
  const saved = invoicingSettings.connection;
  const connection = saved ? { ...saved, verifiedAt: saved.verifiedAt.toISOString() } : null;
  return (
    <>
      <h2 className="sr-only">{t('title')}</h2>
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <Card aria-labelledby="stripe-title">
        <CardHeader>
          <CardTitle id="stripe-title">{t('stripe')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <StripeStatus view={view} connectForm="connect-stripe" />
          {ownKeys ? (
            <StripeKeysForm
              saved={settings.mode === 'keys'}
              webhookUrl={stripeWebhookUrl(process.env.BETTER_AUTH_URL ?? '', tenantId)}
            />
          ) : null}
        </CardContent>
      </Card>
      <ConnectStripeForm id="connect-stripe" from="settings" />
      <Card id="invoice-data" aria-labelledby="invoice-data-title" className="scroll-mt-20">
        <CardHeader>
          <CardTitle id="invoice-data-title">{tInvoicing('data.title')}</CardTitle>
          <p className="text-sm text-text-secondary">{tInvoicing('data.description')}</p>
        </CardHeader>
        <CardContent>
          <InvoiceDataForm initial={invoiceData} rates={invoicingSettings.rates} />
        </CardContent>
      </Card>
      <Card id="vat-rates" aria-labelledby="vat-rates-title" className="scroll-mt-20">
        <CardHeader>
          <CardTitle id="vat-rates-title">{tInvoicing('rates.title')}</CardTitle>
          <p className="text-sm text-text-secondary">{tInvoicing('rates.description')}</p>
        </CardHeader>
        <CardContent>
          <VatRates rates={invoicingSettings.rates} defaultRate={invoicingSettings.defaultRate} />
        </CardContent>
      </Card>
      <Card
        id="invoicing-service"
        aria-labelledby="invoicing-service-title"
        className="scroll-mt-20"
      >
        <CardHeader>
          <CardTitle id="invoicing-service-title" tabIndex={-1} className="outline-none">
            {tInvoicing('service.title')}
          </CardTitle>
          <p className="text-sm text-text-secondary">{tInvoicing('service.description')}</p>
        </CardHeader>
        <CardContent>
          <InvoicingService
            connection={connection}
            sellerIssuesBills={seller?.kind === 'private'}
            timeZone={timeZone}
          />
        </CardContent>
      </Card>
      <Card id="documents" aria-labelledby="documents-title" className="scroll-mt-20">
        <CardHeader>
          <CardTitle id="documents-title" tabIndex={-1} className="outline-none">
            {tInvoicing('documents.title')}
          </CardTitle>
          <p className="text-sm text-text-secondary">{tInvoicing('documents.description')}</p>
        </CardHeader>
        <CardContent>
          <DocumentsList
            rows={documents.rows}
            total={documents.total}
            status={documentsState.status}
            page={documentsState.page}
            query={queryOf(params)}
            connected={connection !== null}
            headingId="documents-title"
          />
        </CardContent>
      </Card>
      <Card id="paid-orders" aria-labelledby="paid-orders-title" className="scroll-mt-20">
        <CardHeader>
          <CardTitle id="paid-orders-title">{tInvoicing('export.title')}</CardTitle>
          <p className="text-sm text-text-secondary">{tInvoicing('export.description')}</p>
        </CardHeader>
        <CardContent>
          <PaidOrdersExport initial={monthToDate(now, timeZone)} />
        </CardContent>
      </Card>
      {record ? (
        <Card id="sales-record" aria-labelledby="sales-record-title" className="scroll-mt-20">
          <CardHeader>
            <CardTitle id="sales-record-title">{tInvoicing('record.title')}</CardTitle>
            <p className="text-sm text-text-secondary">{tInvoicing('record.description')}</p>
          </CardHeader>
          <CardContent>
            {record === 'error' ? (
              <Alert tone="error">{tInvoicing('record.error')}</Alert>
            ) : (
              <SalesRecord
                record={record}
                quarters={recentQuarters(thisQuarter, RECORD_QUARTERS)}
                params={params}
              />
            )}
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
