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
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  checkoutErrors,
  type CheckoutErrors,
  type CheckoutField,
  type CheckoutNotice,
  type CheckoutValues,
} from '../../../../lib/checkout-forms';
import { installmentAmounts } from '@openeduro/payments/rules';
import type { CartRef } from '../../../../lib/cart';
import { formatMoney } from '../../../../lib/price-forms';
import { RequiredLabel } from '../../(auth)/form-kit';
import { startCheckoutAction, type PaymentStart } from './actions';

const INITIAL: CheckoutValues = { email: '', name: '', plan: 'once', waiver: false };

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
}: {
  /** The cart as the browser keeps it: the server prices it again. */
  cart: readonly CartRef[];
  installments: InstallmentsView | null;
  total: string;
  /** The total of the quote the buyer saw, in minor units, to tell them when the server's price differs. */
  quotedTotal: number;
  /** Told when the payment step opens or closes: the cart stays as it is while it is open. */
  onPayingChange?: (paying: boolean) => void;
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
  const course = { installments: installments?.count ?? null };
  const errors: CheckoutErrors = {
    ...(submitted ? checkoutErrors(values, course) : {}),
    ...serverErrors,
  };
  const errorText = (field: CheckoutField) => {
    const error = errors[field];
    return error ? t(`errors.${error.key}`, error.values) : undefined;
  };

  function change(next: Partial<CheckoutValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(checkoutErrors(values, course)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await startCheckoutAction(cart, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setPayment(result.payment);
      onPayingChange?.(true);
      return;
    }
    if (result && 'fields' in result) {
      setServerErrors(result.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(result?.notice ?? 'unexpected');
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

  const waiverError = errorText('waiver');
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
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-waiver`}
            className="mt-0.5"
            checked={values.waiver}
            aria-invalid={waiverError ? true : undefined}
            aria-describedby={waiverError ? `${ids}-waiver-error` : `${ids}-waiver-hint`}
            onCheckedChange={(state) => change({ waiver: state === true })}
          />
          <label htmlFor={`${ids}-waiver`} className="text-sm">
            <RequiredLabel>{t('waiver')}</RequiredLabel>
          </label>
        </div>
        {waiverError ? (
          <p id={`${ids}-waiver-error`} className="text-sm text-danger-foreground">
            {waiverError}
          </p>
        ) : (
          <p id={`${ids}-waiver-hint`} className="text-sm text-text-secondary">
            {t('waiverHint')}
          </p>
        )}
      </div>
      <Button type="submit" className="self-start" aria-disabled={pending || undefined}>
        {t('next')}
      </Button>
    </form>
  );
}

/**
 * Stripe's payment form for the started order (Checkout Sessions, `ui_mode: elements`): Stripe confirms the payment
 * and sends the buyer to the ThankYou page. Against the e2e stub (no Stripe.js offline) a plain button pays.
 */
function PaymentStep({
  payment,
  quotedTotal,
  buyer,
  onChange,
}: {
  payment: PaymentStart;
  quotedTotal: number;
  buyer: CheckoutValues;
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
