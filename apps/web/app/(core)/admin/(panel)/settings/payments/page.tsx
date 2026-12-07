import { withTenant } from '@openeduro/db';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import { paymentNoticeOf, stripeWebhookUrl } from '../../../../../../lib/payment-forms';
import { currentPaymentSettings, getPaymentDeps } from '../../../../../../lib/payments';
import { requirePlatform } from '../../../../../../lib/platform';
import { ConnectStripeForm, StripeStatus } from '../../../payments-ui';
import { StripeKeysForm } from './stripe-keys-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.settings.payments');
  return { title: t('title') };
}

/**
 * Mockup `SettingsPayments` (PLAN 3, ADR 0030): the platform's Stripe account, linked through the installation's
 * Connect platform, or its own keys on an installation without one. The invoice data comes with invoicing.
 */
export default async function PaymentSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId } = await requirePlatform();
  const t = await getTranslations('web.settings.payments');
  const deps = getPaymentDeps();
  const settings = await withTenant(await getOrm(), tenantId, (em) =>
    currentPaymentSettings({ em, tenantId }),
  );
  const notice = paymentNoticeOf((await searchParams).notice);
  const view = { ...settings, connect: deps.connect };
  const ownKeys = settings.mode === 'keys' || (!deps.connect && settings.mode === null);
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
    </>
  );
}
