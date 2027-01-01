'use client';

import { ANSWER_MAX } from '@openeduro/booking/rules';
import { legalKey } from '@openeduro/consents/rules';
import {
  Alert,
  Button,
  FormField,
  Input,
  Link,
  RadioCards,
  Select,
  Skeleton,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  bookErrors,
  type BookErrors,
  type BookField,
  type BookResult,
  type BookValues,
  type OfferedType,
} from '../../../../lib/book-forms';
import { STUDENT_BOOKINGS_PATH, meetingWhen, timeZoneLabel } from '../../../../lib/booking-forms';
import { RequiredLabel } from '../../(auth)/form-kit';
import {
  ConsentBox,
  MarketingBox,
  TermsBox,
  useCheckoutLegal,
} from '../../(shop)/checkout/consents';
import { SlotPicker } from '../../slot-picker';
import { bookAction, bookingTimesAction } from './actions';

/** Every time zone the browser knows, the visitor's own first found. */
const allZones = (own: string): string[] => {
  const known =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set([...known, own])].sort();
};

/** The form of mockup BookingPage: what, when by the visitor's clock, who, and the terms of cancelling. */
export function BookingForm({
  types,
  initial,
  platformTimeZone,
  user,
}: {
  types: readonly OfferedType[];
  initial: { typeId: string; starts: string[] };
  platformTimeZone: string;
  /** The signed-in person: they book for their own account. */
  user: { name: string; email: string } | null;
}) {
  const t = useTranslations('web.booking');
  const tNotices = useTranslations('web.bookingNotices');
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const { links } = useCheckoutLegal();
  const [values, setValues] = useState<BookValues>({
    typeId: initial.typeId,
    start: '',
    name: user?.name ?? '',
    email: user?.email ?? '',
    answer: '',
    rules: false,
    terms: false,
    marketing: false,
  });
  const [starts, setStarts] = useState<readonly string[] | null>(initial.starts);
  // The server does not know the visitor's time zone: the page starts with the platform's and follows the browser.
  const [timeZone, setTimeZone] = useState(platformTimeZone);
  const [zones, setZones] = useState<readonly string[]>([platformTimeZone]);
  useEffect(() => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone || platformTimeZone;
    setTimeZone(own);
    setZones(allZones(own));
  }, [platformTimeZone]);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<BookErrors>({});
  const [result, setResult] = useState<BookResult | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  /** The type whose times were asked for last: an older answer is not shown. */
  const wantedType = useRef(initial.typeId);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const doneHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (result?.ok && result.status !== 'pay') doneHeading.current?.focus();
  }, [result]);

  const type = types.find(({ id }) => id === values.typeId) ?? types[0];
  const zoneOptions = useMemo(
    () => zones.map((zone) => ({ zone, label: timeZoneLabel(zone, locale, new Date()) })),
    [zones, locale],
  );
  if (!type) return null;
  const fromPackage = type.left > 0;
  const paid = !fromPackage && type.price !== null;
  const legal = { legal: !paid && !fromPackage && links.length > 0 };
  const errors: BookErrors = { ...(submitted ? bookErrors(values, legal) : {}), ...serverErrors };
  const errorText = (field: BookField) => {
    const error = errors[field];
    return error ? t(`errors.${error.key}`, error.values) : undefined;
  };

  // While the answer is on its way, the form stays as it was sent: the page then says what was booked.
  function change(next: Partial<BookValues>) {
    if (pendingRef.current) return;
    setValues((current) => ({ ...current, ...next }));
    setServerErrors({});
  }

  async function loadTimes(typeId: string) {
    if (pendingRef.current) return;
    wantedType.current = typeId;
    setStarts(null);
    change({ typeId, start: '' });
    const found = await bookingTimesAction(typeId).catch(() => null);
    if (wantedType.current !== typeId) return;
    setStarts(found ?? []);
    if (!found) setResult({ ok: false, notice: 'notFound' });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || !starts || !type) return;
    setSubmitted(true);
    setResult(null);
    if (Object.keys(bookErrors(values, legal)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const answer: BookResult = await bookAction({
      ...values,
      timeZone,
      legalKey: legalKey(links),
      price: type.priceKey,
    }).catch(() => ({ ok: false as const, notice: 'unexpected' as const }));
    if (answer.ok && answer.status === 'pay') {
      // The form stays busy while the page leaves for the payment.
      router.push(answer.path);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    if (!answer.ok && 'fields' in answer) {
      setServerErrors(answer.fields);
      focusFirstInvalid();
      return;
    }
    setResult(answer);
    if (answer.ok) return;
    if ('notice' in answer && answer.notice === 'slotTaken') await loadTimes(type.id);
    if ('notice' in answer && (answer.notice === 'legalChanged' || answer.notice === 'conflict')) {
      change({ terms: false });
      setSubmitted(false);
      router.refresh();
    }
  }

  if (result?.ok && result.status !== 'pay') {
    const when = meetingWhen(new Date(values.start), locale, timeZone);
    return (
      <section className="flex max-w-2xl flex-col items-start gap-3 rounded-xl border border-border bg-surface p-6">
        <h2 ref={doneHeading} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t(`done.${result.status}.title`)}
        </h2>
        <p className="font-medium">{t('done.meeting', { name: type.name, when })}</p>
        <p role="status">{t(`done.${result.status}.text`, { email: values.email.trim() })}</p>
        {result.status === 'booked' ? (
          <Button asChild>
            <Link href={STUDENT_BOOKINGS_PATH}>{t('done.mine')}</Link>
          </Button>
        ) : null}
      </section>
    );
  }

  const notice = result && !result.ok && 'notice' in result ? result.notice : null;
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
    >
      <div className="flex min-w-0 flex-col gap-6">
        {notice ? (
          <Alert tone="error">
            {notice === 'legalChanged' ||
            notice === 'tooManyTries' ||
            notice === 'notReady' ||
            notice === 'conflict'
              ? t(`notices.${notice}`)
              : tNotices(notice)}
          </Alert>
        ) : null}
        <section
          aria-labelledby={`${ids}-type`}
          className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6"
        >
          <h2 id={`${ids}-type`} className="text-lg font-semibold">
            {t('type')}
          </h2>
          <RadioCards
            aria-labelledby={`${ids}-type`}
            value={values.typeId}
            onValueChange={(typeId) => void loadTimes(typeId)}
            className="sm:grid-cols-2"
            options={types.map((each) => ({
              value: each.id,
              title: t('typeTitle', { name: each.name, minutes: each.minutes }),
              description: t('typeSummary', {
                price: each.left > 0 ? t('left', { count: each.left }) : (each.price ?? t('free')),
                place: t(`places.${each.place}`),
              }),
            }))}
          />
        </section>
        <section
          aria-labelledby={`${ids}-time`}
          className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6"
        >
          <h2 id={`${ids}-time`} className="text-lg font-semibold">
            {t('time')}
          </h2>
          <FormField id={`${ids}-zone`} label={t('timeZone')}>
            {(props) => (
              <Select
                {...props}
                value={timeZone}
                onChange={(event) => {
                  if (!pendingRef.current) setTimeZone(event.target.value);
                }}
              >
                {zoneOptions.map(({ zone, label }) => (
                  <option key={zone} value={zone}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {starts ? (
            <SlotPicker
              starts={starts}
              timeZone={timeZone}
              value={values.start}
              onChange={(start) => change({ start })}
              error={errorText('start')}
            />
          ) : (
            <div role="status" aria-label={t('loading')}>
              <Skeleton className="h-64 w-full" />
            </div>
          )}
        </section>
      </div>
      <section
        aria-labelledby={`${ids}-details`}
        className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:sticky lg:top-6"
      >
        <h2 id={`${ids}-details`} className="text-lg font-semibold">
          {t('details')}
        </h2>
        <p role="status" className="text-sm text-text-secondary">
          {values.start
            ? t('chosen', { when: meetingWhen(new Date(values.start), locale, timeZone) })
            : t('notChosen')}
        </p>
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
        <FormField
          id={`${ids}-email`}
          label={<RequiredLabel>{t('email')}</RequiredLabel>}
          hint={user ? t('emailOwn') : undefined}
          error={errorText('email')}
        >
          {(field) => (
            <Input
              {...field}
              type="email"
              required
              autoComplete="email"
              readOnly={user !== null}
              value={values.email}
              onChange={(event) => change({ email: event.target.value })}
            />
          )}
        </FormField>
        {type.question ? (
          <FormField
            id={`${ids}-answer`}
            label={t('question', { question: type.question })}
            aside={t('counter', { count: values.answer.trim().length, max: ANSWER_MAX })}
            hint={t('questionHint')}
            error={errorText('answer')}
          >
            {(field) => (
              <Textarea
                {...field}
                rows={4}
                value={values.answer}
                onChange={(event) => change({ answer: event.target.value })}
              />
            )}
          </FormField>
        ) : null}
        <ConsentBox
          required
          checked={values.rules}
          onChange={(rules) => change({ rules })}
          error={errorText('rules')}
        >
          {t(fromPackage ? 'rulesPackage' : 'rules', { hours: type.cancelHours })}
        </ConsentBox>
        {paid || fromPackage ? null : (
          <>
            <TermsBox
              checked={values.terms}
              onChange={(terms) => change({ terms })}
              error={errorText('terms')}
            />
            <MarketingBox
              checked={values.marketing}
              onChange={(marketing) => change({ marketing })}
            />
          </>
        )}
        <Button type="submit" aria-disabled={pending || !starts || undefined}>
          {fromPackage
            ? t('submit.package')
            : paid
              ? t('submit.pay', { price: type.price ?? '' })
              : t('submit.free')}
        </Button>
        {paid ? <p className="text-sm text-text-secondary">{t('holdNote')}</p> : null}
      </section>
    </form>
  );
}
