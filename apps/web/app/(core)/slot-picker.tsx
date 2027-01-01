'use client';

import { localTime, weekdayOf } from '@openeduro/booking/rules';
import { Button, cn } from '@openeduro/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useState } from 'react';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

const utcDay = (date: string) => new Date(`${date}T12:00:00Z`);
const monthOf = (date: string) => date.slice(0, 7);
const shiftMonth = (month: string, by: number) => {
  const day = utcDay(`${month}-01`);
  day.setUTCMonth(day.getUTCMonth() + by);
  return day.toISOString().slice(0, 7);
};
const daysIn = (month: string) => {
  const last = utcDay(`${shiftMonth(month, 1)}-01`);
  last.setUTCDate(0);
  return Array.from(
    { length: last.getUTCDate() },
    (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`,
  );
};

/**
 * Chooses a free time (mockup BookingPage): a month whose days with free times are buttons, and the chosen day's times
 * as radio buttons, both by the clock of `timeZone`. All free times come at once, so no month waits for the server.
 */
export function SlotPicker({
  starts,
  timeZone,
  value,
  onChange,
  error,
}: {
  /** Moments a meeting can start at, the earliest first. */
  starts: readonly string[];
  timeZone: string;
  value: string;
  onChange: (start: string) => void;
  error: string | undefined;
}) {
  const t = useTranslations('web.slots');
  const locale = useLocale();
  const id = useId();
  const days = useMemo(() => {
    const byDay = new Map<string, string[]>();
    for (const start of starts) {
      const { date } = localTime(new Date(start), timeZone);
      byDay.set(date, [...(byDay.get(date) ?? []), start]);
    }
    return byDay;
  }, [starts, timeZone]);
  const dates = [...days.keys()];
  const chosenDay = value ? localTime(new Date(value), timeZone).date : '';
  const [picked, setPicked] = useState(chosenDay);
  // Another type or time zone may leave the picked day without free times.
  const day = days.has(chosenDay) ? chosenDay : days.has(picked) ? picked : '';
  const firstMonth = monthOf(dates[0] ?? '');
  const lastMonth = monthOf(dates.at(-1) ?? '');
  const [turned, setTurned] = useState('');
  const month = turned >= firstMonth && turned <= lastMonth ? turned : monthOf(day) || firstMonth;

  if (dates.length === 0) {
    return (
      <p role="status" className="rounded-lg bg-surface-muted p-4 text-sm text-text-secondary">
        {t('none')}
      </p>
    );
  }
  const format = (options: Intl.DateTimeFormatOptions, date: string) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(utcDay(date));
  const time = (start: string) =>
    new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(
      new Date(start),
    );
  const monthDays = daysIn(month);
  const blanks = weekdayOf(monthDays[0] ?? '') - 1;
  const firstFree = monthDays.find((date) => days.has(date));
  const turn = (by: number) => {
    const next = shiftMonth(month, by);
    if (next >= firstMonth && next <= lastMonth) setTurned(next);
  };
  // Without a day there is no time to choose yet: the error belongs to the month's first free day, or to the way to
  // another month when this one has none.
  const invalid = error && !day ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {};
  const needsDay = firstFree ? {} : invalid;
  return (
    // Side by side on a page, one under the other in a dialog.
    <div className="@container">
      <div className="grid gap-6 @xl:grid-cols-2">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p id={`${id}-month`} aria-live="polite" className="text-sm font-medium">
              {format({ month: 'long', year: 'numeric' }, `${month}-01`)}
            </p>
            <span className="flex gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('previousMonth')}
                // Not `disabled`: a button that turns off under the focus would lose it.
                aria-disabled={month <= firstMonth || undefined}
                {...(month > firstMonth && month >= lastMonth ? needsDay : {})}
                onClick={() => turn(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('nextMonth')}
                aria-disabled={month >= lastMonth || undefined}
                {...(month < lastMonth ? needsDay : {})}
                onClick={() => turn(1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </span>
          </div>
          <div role="group" aria-labelledby={`${id}-month`} className="grid grid-cols-7 gap-1">
            {/* 1 March 2027 is a Monday. */}
            {[1, 2, 3, 4, 5, 6, 7].map((weekday) => (
              <span
                key={weekday}
                aria-hidden="true"
                className="py-1 text-center text-xs text-text-secondary"
              >
                {format({ weekday: 'short' }, `2027-03-0${weekday}`)}
              </span>
            ))}
            {Array.from({ length: blanks }, (_, index) => (
              <span key={`blank-${index}`} />
            ))}
            {monthDays.map((date) => {
              const free = days.get(date)?.length ?? 0;
              const number = Number(date.slice(8));
              if (free === 0) {
                return (
                  <span
                    key={date}
                    aria-hidden="true"
                    className="flex h-10 items-center justify-center text-sm text-text-secondary tabular-nums opacity-60"
                  >
                    {number}
                  </span>
                );
              }
              return (
                <button
                  key={date}
                  type="button"
                  aria-pressed={date === day}
                  aria-label={t('day', {
                    date: format({ weekday: 'long', day: 'numeric', month: 'long' }, date),
                    count: free,
                  })}
                  {...(date === firstFree ? invalid : {})}
                  onClick={() => {
                    setPicked(date);
                    setTurned(month);
                    if (value && chosenDay !== date) onChange('');
                  }}
                  className={cn(
                    'flex h-10 items-center justify-center rounded-md border text-sm font-medium tabular-nums',
                    focusRing,
                    date === day
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-control-border bg-surface hover:bg-surface-muted',
                  )}
                >
                  {number}
                </button>
              );
            })}
          </div>
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">
            {day
              ? t('hours', {
                  date: format({ weekday: 'long', day: 'numeric', month: 'long' }, day),
                })
              : t('hoursNoDay')}
          </legend>
          {day ? (
            <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto p-1">
              {(days.get(day) ?? []).map((start, index) => (
                <label
                  key={start}
                  className="relative flex h-10 cursor-pointer items-center justify-center rounded-md border border-control-border bg-surface text-sm font-medium tabular-nums hover:bg-surface-muted has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
                >
                  <input
                    type="radio"
                    name={`${id}-start`}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    checked={value === start}
                    aria-invalid={error && index === 0 ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={() => onChange(start)}
                  />
                  {time(start)}
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-text-secondary">{t('pickDay')}</p>
          )}
          {error ? (
            <p id={`${id}-error`} className="text-sm text-danger-foreground">
              {error}
            </p>
          ) : null}
        </fieldset>
      </div>
    </div>
  );
}
