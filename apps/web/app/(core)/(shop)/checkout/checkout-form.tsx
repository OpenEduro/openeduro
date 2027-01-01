'use client';

import {
  Alert,
  Button,
  Checkbox,
  FormField,
  Input,
  RadioCards,
  useFocusFirstInvalid,
} from '@openeduro/ui';
// `pure`: Stripe.js loads when the payment form needs it, not with every page that imports this file.
import { loadStripe } from '@stripe/stripe-js/pure';
import type { StripeCheckoutElementsSdk } from '@stripe/stripe-js';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  checkoutErrors,
  type CouponRefusal,
  type CheckoutErrors,
  type CheckoutField,
  type CheckoutNotice,
  type CheckoutValues,
} from '../../../../lib/checkout-forms';
import { legalKey } from '@openeduro/consents/rules';
import { installmentAmounts } from '@openeduro/payments/rules';
import {
  EMPTY_BILLING,
  billingErrors,
  changedBilling,
  wantsDocument,
  type BillingErrors,
  type BillingField,
  type BillingOffer,
  type BillingValues,
} from '../../../../lib/billing-forms';
import type { CartRef } from '../../../../lib/cart';
import { formatMoney } from '../../../../lib/price-forms';
import { RequiredLabel } from '../../(auth)/form-kit';
import type { PaymentStart } from '../../../../lib/payment-start';
import { startCheckoutAction } from './actions';
import { ConsentBox, MarketingBox, TermsBox, useCheckoutLegal } from './consents';

const INITIAL: CheckoutValues = {
  email: '',
  name: '',
  plan: 'once',
  terms: false,
  waiver: false,
  marketing: false,
};

export const BillingOfferContext = createContext<BillingOffer | null>(null);

/**
 * What "Kupuję jako" offers on the platform (PLAN 3 invoicing, ADR 0033), read by the checkout page on the server and
 * handed to the form below the cart: invoices, bills or nothing (null when it could not be read: no fieldset then).
 */
export function CheckoutBillingOffer({
  billingOffer,
  children,
}: {
  billingOffer: BillingOffer | null;
  children: ReactNode;
}) {
  return <BillingOfferContext value={billingOffer}>{children}</BillingOfferContext>;
}

interface InstallmentsView {
  count: number;
  /** The first installment and the next ones, formatted. */
  first: string;
  rest: string;
}

/**
 * The form of mockup Checkout (PLAN 3, ADR 0030): the buyer's details, the plan (at once, or the course's
 * installments by card) and the waiver of the withdrawal right; then Stripe's payment form for the started order.
 * Stripe's form replaces the mockup's own BLIK and bank fields (D4): Stripe shows the methods the account takes.
 */
export function CheckoutForm({
  cart,
  installments,
  total,
  quotedTotal,
  onPayingChange,
  onCouponRefused,
  onChanged,
  cartBusy = false,
}: {
  /** The cart as the browser keeps it, the offers added and the code applied: the server prices them again. */
  cart: { refs: readonly CartRef[]; offers: readonly CartRef[]; code: string | null };
  installments: InstallmentsView | null;
  total: string;
  /** The total of the quote the buyer saw, in minor units, to tell them when the server's price differs. */
  quotedTotal: number;
  /** Told when the payment step opens or closes: the cart stays as it is while it is open. */
  onPayingChange?: (paying: boolean) => void;
  /** The coupon refused for this buyer (ADR 0034): the cart shows the refusal at the coupon field. */
  onCouponRefused?: (code: CouponRefusal) => void;
  /** The cart changed on the server: the cart prices it again. */
  onChanged?: () => void;
  /**
   * The cart is being priced again (a code applied, an offer added): "Dalej" waits for its new price, so the order
   * never starts from the cart as it was before the buyer's last change.
   */
  cartBusy?: boolean;
}) {
  const t = useTranslations('web.checkout');
  const ids = useId();
  const [values, setValues] = useState(INITIAL);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<CheckoutErrors>({});
  const [notice, setNotice] = useState<CheckoutNotice>();
  const [payment, setPayment] = useState<PaymentStart | null>(null);
  const [backFromPayment, setBackFromPayment] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // "Kupuję jako" (PLAN 3 invoicing, ADR 0033): shown only when the platform issues documents.
  const offer = useContext(BillingOfferContext);
  const [billing, setBilling] = useState(EMPTY_BILLING);
  const [billingServerErrors, setBillingServerErrors] = useState<BillingErrors>({});
  const documents = offer?.documents ?? null;
  const { links } = useCheckoutLegal();
  const router = useRouter();

  // Installments gone from the cart (an item removed): the plan goes back to paying at once.
  useEffect(() => {
    if (!installments && values.plan === 'installments') {
      setValues((current) => ({ ...current, plan: 'once' }));
    }
  }, [installments, values.plan]);

  // Back from the payment step ("Zmień dane"): the focus goes to the details' first field, not the page's start.
  useEffect(() => {
    if (!backFromPayment || payment) return;
    formRef.current?.querySelector('input')?.focus();
    setBackFromPayment(false);
  }, [backFromPayment, payment, formRef]);
  const course = { installments: installments?.count ?? null, legal: links.length > 0 };
  const errors: CheckoutErrors = {
    ...(submitted ? checkoutErrors(values, course) : {}),
    ...serverErrors,
  };
  const errorText = (field: CheckoutField) => {
    const error = errors[field];
    return error ? t(`errors.${error.key}`, error.values) : undefined;
  };
  const billingFieldErrors: BillingErrors = {
    ...(submitted && documents ? billingErrors(billing, documents) : {}),
    ...billingServerErrors,
  };

  function change(next: Partial<CheckoutValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors({});
  }

  function changeBilling(next: Partial<BillingValues>) {
    setBilling((current) => changedBilling(current, next, values.name));
    setBillingServerErrors({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || cartBusy) return;
    setSubmitted(true);
    setNotice(undefined);
    const invalidBilling = documents ? Object.keys(billingErrors(billing, documents)).length : 0;
    if (Object.keys(checkoutErrors(values, course)).length > 0 || invalidBilling > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    // The cart stays as it is while the start answers: what is paid is what the summary shows.
    onPayingChange?.(true);
    const result = await startCheckoutAction(
      { refs: cart.refs, offers: cart.offers, couponCode: cart.code },
      { ...values, billing: documents ? billing : null, legalKey: legalKey(links) },
    ).catch(() => null);
    if (result?.ok && 'paid' in result) {
      // Discounted to nothing and paid already (ADR 0034 D3): no payment form. The form stays busy while it leaves.
      window.location.assign(result.paid);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setPayment(result.payment);
      return;
    }
    onPayingChange?.(false);
    if (result && 'fields' in result) {
      setServerErrors(result.fields);
      focusFirstInvalid();
      return;
    }
    if (result && 'billing' in result) {
      setBillingServerErrors(result.billing);
      focusFirstInvalid();
      return;
    }
    if (result && 'coupon' in result) {
      onCouponRefused?.(result.coupon);
      return;
    }
    const failed = result?.notice ?? 'unexpected';
    setNotice(failed);
    if (failed === 'changed') onChanged?.();
    if (failed === 'legalChanged') {
      // Other documents than those ticked: the page shows the new ones, to accept again.
      change({ terms: false });
      setSubmitted(false);
      router.refresh();
    }
  }

  if (payment) {
    return (
      <PaymentStep
        payment={payment}
        quotedTotal={quotedTotal}
        buyer={values}
        onChange={() => {
          setPayment(null);
          onPayingChange?.(false);
          setBackFromPayment(true);
        }}
      />
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby={`${ids}-details`}
      className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id={`${ids}-details`} className="text-lg font-semibold">
        {t('details')}
      </h2>
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <FormField
        id={`${ids}-email`}
        label={<RequiredLabel>{t('email')}</RequiredLabel>}
        hint={errorText('email') ? undefined : t('emailHint')}
        error={errorText('email')}
      >
        {(field) => (
          <Input
            {...field}
            type="email"
            required
            autoComplete="email"
            value={values.email}
            onChange={(event) => change({ email: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-name`}
        label={<RequiredLabel>{t('name')}</RequiredLabel>}
        error={errorText('name')}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="name"
            value={values.name}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </FormField>
      {documents ? (
        <BillingFieldset
          documents={documents}
          values={billing}
          errors={billingFieldErrors}
          onChange={changeBilling}
        />
      ) : null}
      {installments ? (
        <fieldset>
          <legend id={`${ids}-plan`} className="mb-2 text-sm font-medium">
            <RequiredLabel>{t('plan')}</RequiredLabel>
          </legend>
          <RadioCards
            aria-labelledby={`${ids}-plan`}
            value={values.plan}
            onValueChange={(plan) =>
              change({ plan: plan === 'installments' ? 'installments' : 'once' })
            }
            options={[
              { value: 'once', title: t('plans.once'), description: total },
              {
                value: 'installments',
                title: t('plans.installments', { count: installments.count }),
                description: t('plans.installmentsDescription', {
                  first: installments.first,
                  rest: installments.rest,
                }),
              },
            ]}
            className="sm:grid-cols-2"
          />
        </fieldset>
      ) : null}
      <TermsBox
        checked={values.terms}
        onChange={(terms) => change({ terms })}
        error={errorText('terms')}
      />
      <ConsentBox
        required
        checked={values.waiver}
        onChange={(waiver) => change({ waiver })}
        error={errorText('waiver')}
        hint={t('waiverHint')}
      >
        {t('waiver')}
      </ConsentBox>
      <MarketingBox checked={values.marketing} onChange={(marketing) => change({ marketing })} />
      <BillingNote offer={offer} wantsDocument={documents !== null && wantsDocument(billing)} />
      <Button type="submit" className="self-start" aria-disabled={pending || cartBusy || undefined}>
        {t('next')}
      </Button>
    </form>
  );
}

/**
 * "Kupuję jako" of mockup Checkout (PLAN 3 invoicing, ADR 0033): a company with its NIP and address, or a person who
 * ticks "Chcę fakturę" for an invoice in their name. An unregistered seller issues bills to people only: no "Firma",
 * and the box reads "Chcę rachunek". Addresses are Polish for now.
 */
export function BillingFieldset({
  documents,
  values,
  errors,
  onChange,
}: {
  documents: 'invoice' | 'bill';
  values: BillingValues;
  errors: BillingErrors;
  onChange: (next: Partial<BillingValues>) => void;
}) {
  const t = useTranslations('web.checkout.billing');
  const tInvoicing = useTranslations('invoicing');
  const ids = useId();
  const company = documents === 'invoice' && values.kind === 'company';
  const errorText = (field: BillingField) => {
    const error = errors[field];
    if (!error) return undefined;
    // The seller issues bills to persons only: the module's own words.
    return error.key === 'personOnly'
      ? tInvoicing('errors.person-only')
      : t(`errors.${error.key}`, error.values);
  };
  const kindError = errorText('kind');
  const text = (
    field: Exclude<BillingField, 'kind'>,
    label: string,
    autoComplete: string,
    hint?: string,
  ) => {
    const error = errorText(field);
    return (
      <FormField
        id={`${ids}-${field}`}
        label={<RequiredLabel>{label}</RequiredLabel>}
        hint={error ? undefined : hint}
        error={error}
      >
        {(props) => (
          <Input
            {...props}
            required
            autoComplete={autoComplete}
            // Not numeric: a NIP may be typed with its PL prefix or dashes (normalizeNip takes them).
            inputMode={field === 'taxId' ? 'text' : undefined}
            className={field === 'taxId' ? 'font-mono tabular-nums' : undefined}
            value={values[field]}
            onChange={(event) => onChange({ [field]: event.target.value })}
          />
        )}
      </FormField>
    );
  };
  return (
    <fieldset className="flex flex-col gap-4">
      {documents === 'invoice' ? (
        <legend id={`${ids}-kind`} className="mb-2 text-sm font-medium">
          <RequiredLabel>{t('legend')}</RequiredLabel>
        </legend>
      ) : (
        <legend className="sr-only">{t('documentLegend')}</legend>
      )}
      {documents === 'invoice' ? (
        <div className="flex flex-col gap-1.5">
          <RadioCards
            aria-labelledby={`${ids}-kind`}
            aria-required
            aria-invalid={kindError ? true : undefined}
            aria-describedby={kindError ? `${ids}-kind-error` : undefined}
            value={values.kind}
            onValueChange={(kind) => onChange({ kind: kind === 'company' ? 'company' : 'person' })}
            options={(['person', 'company'] as const).map((kind) => ({
              value: kind,
              title: t(`kinds.${kind}`),
              description: t(`kindDescriptions.${kind}`),
            }))}
            className="sm:grid-cols-2"
          />
          {kindError ? (
            <p id={`${ids}-kind-error`} className="text-sm text-danger-foreground">
              {kindError}
            </p>
          ) : null}
        </div>
      ) : null}
      {company ? (
        <>
          {text('name', t('companyName'), 'organization')}
          {text('taxId', t('taxId'), 'off', t('taxIdHint'))}
        </>
      ) : (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-wants`}
            className="mt-0.5"
            checked={values.wantsInvoice}
            onCheckedChange={(state) => onChange({ wantsInvoice: state === true })}
          />
          <label htmlFor={`${ids}-wants`} className="text-sm">
            {documents === 'bill' ? t('wantsBill') : t('wantsInvoice')}
          </label>
        </div>
      )}
      {!company && values.wantsInvoice
        ? text('name', documents === 'bill' ? t('billName') : t('invoiceName'), 'name')
        : null}
      {company || values.wantsInvoice ? (
        <>
          {text('street', t('street'), 'street-address')}
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            {text('postalCode', t('postalCode'), 'postal-code')}
            {text('city', t('city'), 'address-level2')}
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

/**
 * The checkout's notes from mockup Checkout, each only when it is true: the VAT the prices include (a VAT payer's
 * default rate) and that the invoice or bill comes by e-mail (the invoicing service sends it).
 */
export function BillingNote({
  offer,
  wantsDocument: wanted,
}: {
  offer: BillingOffer | null;
  wantsDocument: boolean;
}) {
  const t = useTranslations('web.checkout.billing');
  const vat = offer?.vatPercent ?? null;
  const email =
    wanted && offer?.documents
      ? t(offer.documents === 'bill' ? 'billByEmail' : 'invoiceByEmail')
      : null;
  if (vat === null && email === null) return null;
  return (
    <p className="text-sm text-text-secondary">
      {vat === null ? null : t('vatIncluded', { percent: vat })} {email}
    </p>
  );
}

/**
 * Stripe's payment form for the started order (Checkout Sessions, `ui_mode: elements`): Stripe confirms the payment
 * and sends the buyer to the ThankYou page. Against the e2e stub (no Stripe.js offline) a plain button pays.
 */
export function PaymentStep({
  payment,
  quotedTotal,
  buyer,
  onChange,
}: {
  payment: PaymentStart;
  quotedTotal: number;
  buyer: Pick<CheckoutValues, 'name' | 'email'>;
  onChange: () => void;
}) {
  const t = useTranslations('web.checkout');
  const locale = useLocale();
  const ids = useId();
  const mount = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sdk = useRef<StripeCheckoutElementsSdk | null>(null);
  const [ready, setReady] = useState(payment.stubUrl !== null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // What is paid now, as the server priced the order: at once, or the first installment.
  const money = (minor: number) => formatMoney(minor, payment.currency, locale);
  const [first = payment.total] =
    payment.installments > 1 ? installmentAmounts(payment.total, payment.installments) : [];
  const due = money(first);
  const repriced = payment.total !== quotedTotal;

  // The details' form is gone: the focus moves to this step's heading, so screen readers announce it.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (payment.stubUrl) return;
    let cancelled = false;
    let destroy = () => {};
    void (async () => {
      const stripe = await loadStripe(payment.publishableKey, {
        ...(payment.stripeAccount ? { stripeAccount: payment.stripeAccount } : {}),
        locale: locale === 'pl' ? 'pl' : 'en',
      });
      if (!stripe || cancelled || !mount.current) return;
      const checkout = stripe.initCheckoutElementsSdk({ clientSecret: payment.clientSecret });
      const element = checkout.createPaymentElement();
      element.mount(mount.current);
      destroy = () => element.destroy();
      sdk.current = checkout;
      setReady(true);
    })().catch(() => setError(t('notices.stripeUnreachable')));
    return () => {
      cancelled = true;
      destroy();
    };
  }, [payment, locale, t]);

  async function pay() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (payment.stubUrl) {
        const response = await fetch(
          `${payment.stubUrl}/test/checkout/sessions/${encodeURIComponent(payment.checkoutSessionId)}/pay`,
          { method: 'POST' },
        );
        const { returnUrl } = (await response.json()) as { returnUrl: string };
        window.location.assign(returnUrl);
        return;
      }
      const loaded = await sdk.current?.loadActions();
      if (loaded?.type !== 'success') throw new Error('Stripe is not ready');
      const result = await loaded.actions.confirm();
      // On success Stripe sends the buyer to the ThankYou page; an error stays here, in Stripe's words.
      if (result.type === 'error') setError(result.error.message);
    } catch {
      setError(t('notices.paymentFailed'));
    }
    setPending(false);
  }

  return (
    <section
      aria-labelledby={`${ids}-payment`}
      className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2
        ref={heading}
        id={`${ids}-payment`}
        tabIndex={-1}
        className="text-lg font-semibold outline-none"
      >
        {t('payment')}
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {buyer.name.trim()} · {buyer.email.trim()}
        </span>
        <Button variant="ghost" size="sm" onClick={onChange}>
          {t('changeDetails')}
        </Button>
      </div>
      {repriced ? (
        <Alert tone="info">{t('repriced', { total: money(payment.total) })}</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {payment.stubUrl ? (
        <p className="text-sm text-text-secondary">{t('testPayment')}</p>
      ) : (
        <div ref={mount} aria-busy={!ready || undefined} className="min-h-24" />
      )}
      <Button
        className="self-start"
        onClick={pay}
        disabled={!ready}
        aria-disabled={pending || undefined}
      >
        {t('pay', { amount: due })}
      </Button>
      <p className="text-sm text-text-secondary">{t('stripeNote')}</p>
    </section>
  );
}
