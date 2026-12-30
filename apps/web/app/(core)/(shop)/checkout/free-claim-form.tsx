'use client';

import { legalKey } from '@openeduro/consents/rules';
import { Alert, Button, FormField, Input, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { CartRef } from '../../../../lib/cart';
import { writeCart } from '../../../../lib/cart';
import { checkoutErrors, type CheckoutErrors } from '../../../../lib/checkout-forms';
import type { FreeClaimResult } from '../../../../lib/free-claim';
import { RequiredLabel } from '../../(auth)/form-kit';
import { claimFreeAction } from './actions';
import { MarketingBox, TermsBox, useCheckoutLegal } from './consents';

/**
 * "Odbierz" for a cart of free products (D7, ADR 0032): an email and a name, no payment. The products that ask for a
 * confirmation send a link first; the others open at once, and their email brings the sign-in link.
 */
export function FreeClaimForm({ cart }: { cart: readonly CartRef[] }) {
  const t = useTranslations('web.freeClaim');
  const tCheckout = useTranslations('web.checkout');
  const ids = useId();
  const [values, setValues] = useState({ email: '', name: '', terms: false, marketing: false });
  const { links } = useCheckoutLegal();
  const router = useRouter();
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<CheckoutErrors>({});
  const [result, setResult] = useState<FreeClaimResult | null>(null);
  const pending = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const doneHeading = useRef<HTMLHeadingElement>(null);
  // The form is gone once claimed: the focus moves to the result, so screen readers read it.
  useEffect(() => {
    if (result?.ok) doneHeading.current?.focus();
  }, [result]);
  const check = () =>
    checkoutErrors(
      { ...values, plan: 'once', waiver: true },
      { installments: null, legal: links.length > 0 },
    );
  const errors: CheckoutErrors = { ...(submitted ? check() : {}), ...serverErrors };
  const errorText = (field: 'email' | 'name' | 'terms') => {
    const error = errors[field];
    return error ? tCheckout(`errors.${error.key}`, error.values) : undefined;
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    setSubmitted(true);
    setResult(null);
    if (Object.keys(check()).length > 0) {
      focusFirstInvalid();
      return;
    }
    pending.current = true;
    const answer = await claimFreeAction(cart, { ...values, legalKey: legalKey(links) }).catch(
      () => null,
    );
    pending.current = false;
    if (answer?.ok) writeCart(window.localStorage, []);
    if (answer && !answer.ok && 'fields' in answer) {
      setServerErrors(answer.fields);
      focusFirstInvalid();
      return;
    }
    if (answer && 'notice' in answer && answer.notice === 'legalChanged') {
      // Other documents than those ticked: the page shows the new ones, to accept again.
      setValues((current) => ({ ...current, terms: false }));
      setSubmitted(false);
      router.refresh();
    }
    setResult(answer ?? { ok: false, notice: 'unexpected' });
  }

  if (result?.ok) {
    return (
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-5 sm:p-6">
        <h2 ref={doneHeading} tabIndex={-1} className="text-lg font-semibold outline-none">
          {t(`done.${result.status}.title`)}
        </h2>
        <p role="status">{t(`done.${result.status}.text`, { email: values.email.trim() })}</p>
      </section>
    );
  }
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-labelledby={`${ids}-title`}
      className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <h2 id={`${ids}-title`} className="text-lg font-semibold">
        {t('title')}
      </h2>
      {result && !result.ok && 'notice' in result ? (
        <Alert tone="error">{t(`notices.${result.notice}`)}</Alert>
      ) : null}
      <FormField
        id={`${ids}-email`}
        label={<RequiredLabel>{tCheckout('email')}</RequiredLabel>}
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
            onChange={(event) => {
              setValues((current) => ({ ...current, email: event.target.value }));
              setServerErrors({});
            }}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-name`}
        label={<RequiredLabel>{tCheckout('name')}</RequiredLabel>}
        error={errorText('name')}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="name"
            value={values.name}
            onChange={(event) => {
              setValues((current) => ({ ...current, name: event.target.value }));
              setServerErrors({});
            }}
          />
        )}
      </FormField>
      <TermsBox
        checked={values.terms}
        onChange={(terms) => {
          setValues((current) => ({ ...current, terms }));
          setServerErrors({});
        }}
        error={errorText('terms')}
      />
      <MarketingBox
        checked={values.marketing}
        onChange={(marketing) => setValues((current) => ({ ...current, marketing }))}
      />
      <Button type="submit" className="self-start">
        {t('submit')}
      </Button>
    </form>
  );
}
