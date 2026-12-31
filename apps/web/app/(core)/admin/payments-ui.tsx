import type { AccountState, PaymentMethod, PaymentMode } from '@openeduro/payments/rules';
import { PAYMENT_METHODS } from '@openeduro/payments/rules';
import { Alert, Badge, Button, cn, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { PAYMENT_SETTINGS_PATH, type PaymentNotice } from '../../../lib/payment-forms';
import { connectStripeAction } from './(panel)/settings/payments/actions';

/** The platform's Stripe account as the payment settings and the onboarding step show it (ADR 0030). */
export interface StripeStatusView {
  /** The installation is a Stripe Connect platform: the creator links an account instead of pasting keys. */
  connect: boolean;
  mode: PaymentMode | null;
  state: AccountState;
  accountId: string | null;
  methods: PaymentMethod[];
  /** The platform's own keys are test keys: no real money. */
  testMode: boolean;
}

/** A platform without a Stripe account yet. */
export const NO_STRIPE_ACCOUNT: Omit<StripeStatusView, 'connect'> = {
  mode: null,
  state: 'not-connected',
  accountId: null,
  methods: [],
  testMode: false,
};

const BADGES: Record<AccountState, 'neutral' | 'info' | 'success' | 'warning'> = {
  'not-connected': 'neutral',
  verifying: 'info',
  connected: 'success',
  'needs-action': 'warning',
};

/** Stripe's own dashboard: a full-dashboard account signs in there itself. */
const STRIPE_DASHBOARD = 'https://dashboard.stripe.com/';

/**
 * The form "Połącz Stripe" sends (ADR 0030). It has no fields to show, so it stays outside other forms (the onboarding
 * wizard is one) and the button names it with its `form` attribute.
 */
export function ConnectStripeForm({ id, from }: { id: string; from: 'settings' | 'onboarding' }) {
  return (
    <form id={id} action={connectStripeAction} hidden>
      <input type="hidden" name="from" value={from} />
    </form>
  );
}

/**
 * Mockups SettingsPayments ("Stripe") and Onboarding (step "Płatności"): the account's state, that the money goes to
 * the creator's own account with no fee (invariant 9), Stripe's onboarding while it is not done (its button sends
 * the `ConnectStripeForm` named `connectForm`), and the methods Stripe takes for it. In `keys` mode the keys form
 * takes the button's place.
 */
export function StripeStatus({
  view,
  connectForm,
}: {
  view: StripeStatusView;
  connectForm: string;
}) {
  const t = useTranslations('web.settings.payments');
  const testing = view.testMode && view.state === 'connected';
  const linking = view.connect && view.mode !== 'keys';
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant={testing ? 'warning' : BADGES[view.state]}>
          {t(`states.${testing ? 'test' : view.state}`)}
        </Badge>
        {view.accountId ? (
          <span className="font-mono text-sm text-text-secondary">{view.accountId}</span>
        ) : null}
      </p>
      {testing ? <p className="text-sm">{t('testHint')}</p> : null}
      <p className="text-sm">{t('noFee')}</p>
      {linking && view.state !== 'connected' ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="submit" form={connectForm}>
            {t(`connect.${view.state}`)}
          </Button>
          <span className="text-sm text-text-secondary">{t('connectHint')}</span>
        </div>
      ) : null}
      {linking && view.state === 'connected' ? (
        <Button variant="outline" asChild className="self-start">
          <a href={STRIPE_DASHBOARD} target="_blank" rel="noopener noreferrer">
            {t('dashboard')}
          </a>
        </Button>
      ) : null}
      {view.state === 'connected' ? (
        <section aria-labelledby={`${connectForm}-methods`} className="flex flex-col gap-2">
          <h3 id={`${connectForm}-methods`} className="text-sm font-medium">
            {t('methods.title')}
          </h3>
          <ul className="flex flex-col gap-1 text-sm">
            {PAYMENT_METHODS.map((method) => {
              const active = view.methods.includes(method);
              return (
                <li
                  key={method}
                  className={cn(
                    'grid grid-cols-[1rem_1fr] gap-x-1',
                    !active && 'text-text-secondary',
                  )}
                >
                  <span aria-hidden="true">{active ? '✓' : '–'}</span>
                  <span>
                    {t(`methods.${method}`)}
                    <span className="sr-only">
                      {' '}
                      {active ? t('methods.active') : t('methods.inactive')}
                    </span>
                  </span>
                  {method === 'blik' ? (
                    <span className="col-start-2 text-text-secondary">{t('methods.blikHint')}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-text-secondary">{t('methods.hint')}</p>
        </section>
      ) : null}
    </div>
  );
}

/**
 * Mockup Onboarding, step "Płatności" (PLAN 3): the account's state and "Połącz Stripe"; on an installation without a
 * Connect platform, the way to the settings, where the creator pastes their own keys.
 */
export function OnboardingPaymentsStep({
  view,
  notice,
  connectForm,
}: {
  view: StripeStatusView;
  notice: PaymentNotice | null;
  connectForm: string;
}) {
  const t = useTranslations('web.settings.payments');
  return (
    <div className="flex flex-col gap-4">
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <StripeStatus view={view} connectForm={connectForm} />
      {!view.connect && view.mode === null ? (
        <p className="text-sm">
          {t.rich('ownKeysInSettings', {
            link: (chunks) => <Link href={PAYMENT_SETTINGS_PATH}>{chunks}</Link>,
          })}
        </p>
      ) : null}
    </div>
  );
}
