'use client';

import type { MeetingPlace } from '@openeduro/booking/rules';
import { legalKey } from '@openeduro/consents/rules';
import { Alert, Button, Link, useFocusFirstInvalid } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useContext, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  EMPTY_BILLING,
  billingErrors,
  changedBilling,
  wantsDocument,
  type BillingErrors,
} from '../../../../../../lib/billing-forms';
import { PUBLIC_BOOKING_PATH } from '../../../../../../lib/booking-forms';
import type { PaymentStart } from '../../../../../../lib/payment-start';
import { formatMoney } from '../../../../../../lib/price-forms';
import { CouponField } from '../../../checkout/cart-parts';
import {
  BillingFieldset,
  BillingNote,
  BillingOfferContext,
  PaymentStep,
} from '../../../checkout/checkout-form';
import { ConsentBox, MarketingBox, TermsBox, useCheckoutLegal } from '../../../checkout/consents';
import {
  quoteBookingAction,
  startBookingPaymentAction,
  type BookingPayStart,
  type BookingQuote,
} from './actions';

type Notice = Extract<BookingPayStart, { notice: string }>['notice'];
const OWN_NOTICES = ['holdEnded', 'underway', 'notForSale', 'notReady'] as const;

/** The payment page's form: the document, the consents and the coupon; then Stripe's own form (mockup Checkout). */
export function BookingPayForm({
  token,
  meeting,
  price,
  heldUntil,
  client,
  platformName,
}: {
  token: string;
  meeting: {
    name: string;
    minutes: number;
    when: string;
    timeZone: string;
    place: MeetingPlace;
    cancelHours: number;
  };
  price: { amount: number; currency: string };
  heldUntil: string;
  client: { name: string; email: string };
  platformName: string;
}) {
  const t = useTranslations('web.booking.pay');
  const tBooking = useTranslations('web.booking');
  const tCheckout = useTranslations('web.checkout');
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const offer = useContext(BillingOfferContext);
  const documents = offer?.documents ?? null;
  const { links } = useCheckoutLegal();
  const [billing, setBilling] = useState(EMPTY_BILLING);
  const [billingServerErrors, setBillingServerErrors] = useState<BillingErrors>({});
  const [terms, setTerms] = useState(false);
  const [withdrawal, setWithdrawal] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [quote, setQuote] = useState<BookingQuote>({
    discount: 0,
    total: price.amount,
    coupon: null,
    couponError: null,
  });
  const [couponTyped, setCouponTyped] = useState('');
  const [couponFocus, setCouponFocus] = useState(0);
  const [pricing, setPricing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [payment, setPayment] = useState<PaymentStart | null>(null);
  const [backFromPayment, setBackFromPayment] = useState(false);
  const [until, setUntil] = useState(heldUntil);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const couponInput = useRef<HTMLInputElement>(null);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // Back from the payment step ("Zmień dane"): the focus goes to the form, not the page's start.
  useEffect(() => {
    if (!backFromPayment || payment) return;
    formRef.current?.querySelector<HTMLElement>('input, button')?.focus();
    setBackFromPayment(false);
  }, [backFromPayment, payment, formRef]);
  const money = (minor: number) => formatMoney(minor, price.currency, locale);
  const termsMissing = links.length > 0 && !terms;
  const billingFound = documents ? billingErrors(billing, documents) : {};

  async function applyCoupon(code: string | null) {
    if (pricing || payment) return;
    setPricing(true);
    const answer = await quoteBookingAction(token, code).catch(() => undefined);
    setPricing(false);
    if (answer === undefined) return setNotice('unexpected');
    if (answer === null) return setNotice('holdEnded');
    setCouponTyped(code ?? '');
    setQuote(answer);
    setCouponFocus((count) => count + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || pricing) return;
    setSubmitted(true);
    setNotice(undefined);
    if (termsMissing || !withdrawal || Object.keys(billingFound).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result: BookingPayStart = await startBookingPaymentAction(token, {
      couponCode: quote.coupon,
      billing: documents ? billing : null,
      terms,
      withdrawal,
      marketing,
      legalKey: legalKey(links),
    }).catch(() => ({ ok: false as const, notice: 'unexpected' as const }));
    if (result.ok && 'paid' in result) {
      window.location.assign(result.paid);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    if (result.ok) {
      setUntil(result.heldUntil);
      setPayment(result.payment);
      return;
    }
    if ('billing' in result) {
      setBillingServerErrors(result.billing);
      focusFirstInvalid();
      return;
    }
    if ('coupon' in result) {
      setCouponTyped(quote.coupon ?? '');
      setQuote({ discount: 0, total: price.amount, coupon: null, couponError: result.coupon });
      setCouponFocus((count) => count + 1);
      return;
    }
    if ('fields' in result) {
      focusFirstInvalid();
      return;
    }
    setNotice(result.notice);
    if (result.notice === 'legalChanged') {
      setTerms(false);
      setSubmitted(false);
      router.refresh();
    }
  }

  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: meeting.timeZone,
  }).format(new Date(until));
  const own = OWN_NOTICES.find((each) => each === notice);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-4">
        <Alert tone="info">{t('held', { time })}</Alert>
        {payment ? (
          <PaymentStep
            payment={payment}
            quotedTotal={quote.total}
            buyer={client}
            onChange={() => {
              setPayment(null);
              setBackFromPayment(true);
            }}
          />
        ) : (
          <form
            ref={formRef}
            noValidate
            onSubmit={submit}
            aria-busy={pending || undefined}
            aria-labelledby={`${ids}-details`}
            className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6"
          >
            <h2 id={`${ids}-details`} className="text-lg font-semibold">
              {tCheckout('details')}
            </h2>
            {notice ? (
              <Alert tone="error">
                {own
                  ? t(`notices.${own}`)
                  : tCheckout(`notices.${notice as Exclude<Notice, (typeof OWN_NOTICES)[number]>}`)}
              </Alert>
            ) : null}
            {notice === 'holdEnded' ? (
              <Button asChild variant="outline" className="self-start">
                <Link href={PUBLIC_BOOKING_PATH}>{t('again')}</Link>
              </Button>
            ) : null}
            <p className="text-sm">
              {client.name} · {client.email}
            </p>
            {documents ? (
              <BillingFieldset
                documents={documents}
                values={billing}
                errors={{ ...(submitted ? billingFound : {}), ...billingServerErrors }}
                onChange={(next) => {
                  setBilling((current) => changedBilling(current, next, client.name));
                  setBillingServerErrors({});
                }}
              />
            ) : null}
            <TermsBox
              checked={terms}
              onChange={setTerms}
              error={submitted && termsMissing ? tCheckout('errors.terms') : undefined}
            />
            <ConsentBox
              required
              checked={withdrawal}
              onChange={setWithdrawal}
              error={submitted && !withdrawal ? t('withdrawalMissing') : undefined}
              hint={t('withdrawalHint')}
            >
              {t('withdrawal')}
            </ConsentBox>
            <MarketingBox checked={marketing} onChange={setMarketing} />
            <BillingNote
              offer={offer}
              wantsDocument={documents !== null && wantsDocument(billing)}
            />
            <Button
              type="submit"
              className="self-start"
              aria-disabled={pending || pricing || undefined}
            >
              {tCheckout('next')}
            </Button>
          </form>
        )}
      </div>
      <section
        aria-labelledby={`${ids}-summary`}
        className="order-first flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:order-none"
      >
        <h2 id={`${ids}-summary`} className="text-lg font-semibold">
          {tCheckout('summary')}
        </h2>
        <div className="flex flex-col gap-1">
          <p className="font-medium">
            {tBooking('typeTitle', { name: meeting.name, minutes: meeting.minutes })}
          </p>
          <p className="text-sm">{meeting.when}</p>
          <p className="text-sm text-text-secondary">
            {t('zone', { timeZone: meeting.timeZone.replaceAll('_', ' ') })} ·{' '}
            {tBooking(`places.${meeting.place}`)}
          </p>
          <p className="text-sm text-text-secondary">
            {t('terms', { hours: meeting.cancelHours })}
          </p>
        </div>
        <CouponField
          applied={quote.coupon}
          error={quote.couponError ? { code: quote.couponError, typed: couponTyped } : null}
          busy={pricing || pending || payment !== null}
          inputRef={couponInput}
          focusRequest={couponFocus}
          onApply={(code) => void applyCoupon(code)}
          onRemove={() => void applyCoupon(null)}
        />
        <dl className="flex flex-col gap-2 border-t border-border pt-4">
          {quote.coupon ? (
            <div className="flex justify-between gap-4 text-sm text-success-foreground">
              <dt>{tCheckout('discount', { code: quote.coupon })}</dt>
              <dd>−{money(quote.discount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-4 text-base font-semibold">
            <dt>{tCheckout('total')}</dt>
            <dd>{money(quote.total)}</dd>
          </div>
        </dl>
        <p className="text-sm text-text-secondary">
          {tCheckout('seller', { platform: platformName })}
        </p>
      </section>
    </div>
  );
}
