'use client';

import {
  ADDRESS_MAX,
  BUFFER_MINUTES_MAX,
  CALENDAR_SERVICES,
  CANCEL_HOURS_MAX,
  LINK_MAX,
  MEETING_CURRENCIES,
  MEETING_MINUTES,
  MEETING_NAME_MAX,
  MEETING_PLACES,
  NOTICE_HOURS_MAX,
  QUESTION_MAX,
  serviceOf,
  type CalendarService,
} from '@openeduro/booking/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  Link,
  RadioCards,
  Select,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  meetingTypeErrors,
  meetingTypeValues,
  type BookingNotice,
  type MeetingTypeField,
  type MeetingTypeValues,
} from '../../../../../../lib/booking-forms';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { saveMeetingTypeAction } from '../actions';
import { useBookingErrorText } from './error-text';
import type { MeetingTypeRow } from './meeting-types';

/** "Typ spotkania" (mockup Availability) in a dialog, new or saved; errors stay in it. */
export function MeetingTypeDialog({
  type,
  currency,
  services,
  onClose,
  onCloseAutoFocus,
}: {
  type: MeetingTypeRow | 'new' | null;
  currency: string;
  services: readonly CalendarService[];
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.bookings.types');
  const tBookings = useTranslations('web.bookings');
  const saved = type === 'new' ? null : type;
  return (
    <Dialog
      open={type !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      title={saved ? t('editTitle', { name: saved.name }) : t('newTitle')}
      closeLabel={tBookings('close')}
    >
      {type ? (
        <MeetingTypeForm saved={saved} currency={currency} services={services} onClose={onClose} />
      ) : null}
    </Dialog>
  );
}

function MeetingTypeForm({
  saved,
  currency,
  services,
  onClose,
}: {
  saved: MeetingTypeRow | null;
  currency: string;
  /** The connected ones: only they can make links. */
  services: readonly CalendarService[];
  onClose: () => void;
}) {
  const t = useTranslations('web.bookings.types');
  const tBookings = useTranslations('web.bookings');
  const tNotices = useTranslations('web.bookingNotices');
  const errorText = useBookingErrorText();
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [values, setValues] = useState(() =>
    meetingTypeValues(saved, currency, services.includes('google') ? 'meet' : 'online'),
  );
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<BookingNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = submitted ? meetingTypeErrors(values) : {};
  const unconnected = CALENDAR_SERVICES.some((service) => !services.includes(service));
  const change = (next: Partial<MeetingTypeValues>) =>
    setValues((current) => ({ ...current, ...next }));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(meetingTypeErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveMeetingTypeAction(
      values,
      saved && { id: saved.id, revision: saved.revision },
    ).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (!result?.ok) {
      setNotice(result?.notice ?? 'unexpected');
      return;
    }
    snackbar.show(t(saved ? 'saved' : 'created', { name: values.name.trim() }));
    onClose();
    router.refresh();
  }

  const text = (
    field: MeetingTypeField,
    label: string,
    options: {
      hint?: ReactNode;
      max?: number;
      required?: boolean;
      inputMode?: 'numeric' | 'decimal' | 'url';
    } = {},
  ) => {
    const { required = true } = options;
    const error = errorText(errors[field]);
    return (
      <FormField
        id={`${ids}-${field}`}
        label={required ? <RequiredLabel>{label}</RequiredLabel> : label}
        hint={error ? undefined : options.hint}
        {...(error ? { error } : {})}
        {...(options.max
          ? { aside: t('counter', { count: values[field].trim().length, max: options.max }) }
          : {})}
      >
        {(props) =>
          field === 'question' ? (
            <Textarea
              {...props}
              rows={2}
              value={values[field]}
              onChange={(event) => change({ [field]: event.target.value })}
            />
          ) : (
            <Input
              {...props}
              autoComplete="off"
              inputMode={options.inputMode}
              value={values[field]}
              onChange={(event) => change({ [field]: event.target.value })}
            />
          )
        }
      </FormField>
    );
  };

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{tNotices(notice)}</Alert> : null}
      {text('name', t('fields.name'), { max: MEETING_NAME_MAX })}
      <div className="flex flex-col gap-2">
        <span id={`${ids}-minutes`} className="text-sm font-medium">
          <RequiredLabel>{t('fields.minutes')}</RequiredLabel>
        </span>
        <RadioCards
          aria-labelledby={`${ids}-minutes`}
          value={String(values.minutes)}
          onValueChange={(chosen) => {
            const minutes = MEETING_MINUTES.find((each) => String(each) === chosen);
            if (minutes) change({ minutes });
          }}
          className="grid-cols-2 sm:grid-cols-4"
          options={MEETING_MINUTES.map((minutes) => ({
            value: String(minutes),
            title: t('minutes', { minutes }),
          }))}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {text('price', t('fields.price'), { hint: t('fields.priceHint'), inputMode: 'decimal' })}
        <FormField id={`${ids}-currency`} label={t('fields.currency')}>
          {(props) => (
            <Select
              {...props}
              value={values.currency}
              onChange={(event) => {
                const code = MEETING_CURRENCIES.find((each) => each === event.target.value);
                if (code) change({ currency: code });
              }}
            >
              {MEETING_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {t(`currencies.${code}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>
      <div className="flex flex-col gap-2">
        <span id={`${ids}-place`} className="text-sm font-medium">
          <RequiredLabel>{t('fields.place')}</RequiredLabel>
        </span>
        <RadioCards
          aria-labelledby={`${ids}-place`}
          aria-describedby={unconnected ? `${ids}-connect` : undefined}
          value={values.place}
          onValueChange={(chosen) => {
            const place = MEETING_PLACES.find((each) => each === chosen);
            if (place) change({ place });
          }}
          className="sm:grid-cols-2"
          options={MEETING_PLACES.map((place) => {
            const service = serviceOf(place);
            const missing = service !== null && !services.includes(service);
            return {
              value: place,
              title: tBookings(`places.${place}`),
              description: t(missing ? 'placeHints.connect' : `placeHints.${place}`),
              disabled: missing && values.place !== place,
            };
          })}
        />
        {unconnected ? (
          <p id={`${ids}-connect`} className="text-sm text-text-secondary">
            {t.rich('fields.connect', {
              link: (chunks) => (
                <Link
                  href={INTEGRATIONS_SETTINGS_PATH}
                  className="rounded-sm font-medium text-primary underline"
                >
                  {chunks}
                </Link>
              ),
            })}
          </p>
        ) : null}
      </div>
      {values.place === 'online'
        ? text('link', t('fields.link'), {
            hint: t('fields.linkHint'),
            max: LINK_MAX,
            inputMode: 'url',
          })
        : null}
      {values.place === 'onsite'
        ? text('address', t('fields.address'), { hint: t('fields.addressHint'), max: ADDRESS_MAX })
        : null}
      <div className="grid items-start gap-4 sm:grid-cols-3">
        {text('bufferMinutes', t('fields.buffer'), {
          hint: t('fields.range', { max: BUFFER_MINUTES_MAX }),
          inputMode: 'numeric',
        })}
        {text('noticeHours', t('fields.notice'), {
          hint: t('fields.before', { max: NOTICE_HOURS_MAX }),
          inputMode: 'numeric',
        })}
        {text('cancelHours', t('fields.cancel'), {
          hint: t('fields.before', { max: CANCEL_HOURS_MAX }),
          inputMode: 'numeric',
        })}
      </div>
      {text('question', t('fields.question'), {
        hint: t('fields.questionHint'),
        max: QUESTION_MAX,
        required: false,
      })}
      {saved ? <p className="text-sm text-text-secondary">{t('editNote')}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {tBookings('cancel')}
        </Button>
        <Button type="submit" aria-disabled={pending || undefined}>
          {t(saved ? 'save' : 'create')}
        </Button>
      </div>
    </form>
  );
}
