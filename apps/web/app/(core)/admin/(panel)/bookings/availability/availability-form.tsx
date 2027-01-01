'use client';

import { DAYS_OFF_MAX, RANGES_PER_DAY_MAX, type Availability } from '@openeduro/booking/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  SaveBar,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  WEEKDAYS,
  availabilityErrors,
  availabilityValues,
  newRange,
  type AvailabilityValues,
  type BookingNotice,
  type RangeValues,
} from '../../../../../../lib/booking-forms';
import { saveAvailabilityAction } from '../actions';
import { useBookingErrorText } from './error-text';

const DEFAULT_HOURS = ['09:00', '17:00'] as const;

/** "Godziny dostępności" and "Dni wolne" of mockup Availability, saved together. */
export function AvailabilityForm({
  saved,
  revision: savedRevision,
  timeZone,
}: {
  saved: Availability;
  revision: number;
  timeZone: string;
}) {
  const t = useTranslations('web.bookings.availability');
  const tNotices = useTranslations('web.bookingNotices');
  const errorText = useBookingErrorText();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<AvailabilityValues>(() => availabilityValues(saved));
  const [revision, setRevision] = useState(savedRevision);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<BookingNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = submitted ? availabilityErrors(values) : {};
  // A removed row takes the focus with it: it goes to what stays.
  const [focusOn, setFocusOn] = useState('');
  useEffect(() => {
    if (!focusOn) return;
    document.getElementById(focusOn)?.focus();
    setFocusOn('');
  }, [focusOn]);

  function setDay(day: number, ranges: RangeValues[]) {
    setValues((current) => ({
      ...current,
      days: current.days.map((each, index) => (index === day - 1 ? ranges : each)),
    }));
  }
  const setDaysOff = (daysOff: RangeValues[]) => setValues((current) => ({ ...current, daysOff }));
  const changed = (rows: readonly RangeValues[], key: string, next: Partial<RangeValues>) =>
    rows.map((row) => (row.key === key ? { ...row, ...next } : row));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(availabilityErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveAvailabilityAction(values, revision).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (!result?.ok) {
      setNotice(result?.notice ?? 'unexpected');
      return;
    }
    setRevision(result.value);
    setSubmitted(false);
    snackbar.show(t('saved'));
  }

  const field = (
    row: RangeValues,
    end: 'from' | 'to',
    options: { type: 'time' | 'date'; label: string; onChange: (value: string) => void },
  ) => {
    const id = `${ids}-${row.key}-${end}`;
    const error = errorText(errors[`${row.key}:${end}`]);
    return (
      <div className="flex min-w-32 flex-1 flex-col gap-1">
        <Input
          id={id}
          type={options.type}
          aria-label={options.label}
          invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          value={row[end]}
          onChange={(event) => options.onChange(event.target.value)}
        />
        {error ? (
          <p id={`${id}-error`} className="text-sm text-danger-foreground">
            {error}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {notice ? <Alert tone="error">{tNotices(notice)}</Alert> : null}
      <Card aria-labelledby={`${ids}-hours`}>
        <CardHeader>
          <CardTitle id={`${ids}-hours`}>{t('hours', { timeZone })}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t('hoursHint')}</p>
          <ul className="divide-y divide-border">
            {WEEKDAYS.map((day) => {
              const ranges = values.days[day - 1] ?? [];
              const name = t(`days.${day}`);
              const dayId = `${ids}-day-${day}`;
              return (
                <li
                  key={day}
                  className="grid gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[9rem_1fr]"
                >
                  <div className="flex h-10 items-center gap-3">
                    <Checkbox
                      id={dayId}
                      checked={ranges.length > 0}
                      onCheckedChange={(state) =>
                        setDay(day, state === true ? [newRange(...DEFAULT_HOURS)] : [])
                      }
                    />
                    <label htmlFor={dayId} className="text-sm font-medium">
                      {name}
                    </label>
                  </div>
                  {ranges.length === 0 ? (
                    <p className="flex h-10 items-center text-sm text-text-secondary">
                      {t('closed')}
                    </p>
                  ) : (
                    <div className="flex flex-col items-start gap-2">
                      {ranges.map((range, index) => (
                        <div key={range.key} className="flex w-full items-start gap-2">
                          {field(range, 'from', {
                            type: 'time',
                            label: t('from', { day: name, number: index + 1 }),
                            onChange: (from) => setDay(day, changed(ranges, range.key, { from })),
                          })}
                          <span aria-hidden="true" className="flex h-10 items-center">
                            –
                          </span>
                          {field(range, 'to', {
                            type: 'time',
                            label: t('to', { day: name, number: index + 1 }),
                            onChange: (to) => setDay(day, changed(ranges, range.key, { to })),
                          })}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t('removeRange', { day: name, number: index + 1 })}
                            onClick={() => {
                              setDay(
                                day,
                                ranges.filter(({ key }) => key !== range.key),
                              );
                              setFocusOn(dayId);
                            }}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </div>
                      ))}
                      {ranges.length < RANGES_PER_DAY_MAX ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t('addRangeTo', { day: name })}
                          onClick={() => {
                            const range = newRange();
                            setDay(day, [...ranges, range]);
                            setFocusOn(`${ids}-${range.key}-from`);
                          }}
                        >
                          <Plus aria-hidden="true" />
                          {t('addRange')}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-off`}>
        <CardHeader>
          <CardTitle id={`${ids}-off`}>{t('daysOff')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <p className="text-sm text-text-secondary">{t('daysOffHint')}</p>
          {values.daysOff.map((range, index) => (
            <div key={range.key} className="flex w-full items-start gap-2">
              {field(range, 'from', {
                type: 'date',
                label: t('offFrom', { number: index + 1 }),
                onChange: (from) => setDaysOff(changed(values.daysOff, range.key, { from })),
              })}
              <span aria-hidden="true" className="flex h-10 items-center">
                –
              </span>
              {field(range, 'to', {
                type: 'date',
                label: t('offTo', { number: index + 1 }),
                onChange: (to) => setDaysOff(changed(values.daysOff, range.key, { to })),
              })}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('removeOff', { number: index + 1 })}
                onClick={() => {
                  setDaysOff(values.daysOff.filter(({ key }) => key !== range.key));
                  setFocusOn(`${ids}-add-off`);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            id={`${ids}-add-off`}
            type="button"
            variant="outline"
            size="sm"
            disabled={values.daysOff.length >= DAYS_OFF_MAX}
            onClick={() => {
              const range = newRange();
              setDaysOff([...values.daysOff, range]);
              setFocusOn(`${ids}-${range.key}-from`);
            }}
          >
            <Plus aria-hidden="true" />
            {t('addOff')}
          </Button>
        </CardContent>
      </Card>
      <SaveBar saveLabel={t('save')} disabled={pending} className="rounded-lg border" />
    </form>
  );
}
