// Calendar days in a platform's time zone (CLAUDE.md, invariant 8: stored in UTC, shown in the platform's zone).
// Browser-safe: the student list formats its dates with these too.

const DAY_MS = 24 * 60 * 60 * 1000;

function parts(at: number, timeZone: string): Record<string, number> {
  const values: Record<string, number> = {};
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (const part of format.formatToParts(at)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return values;
}

/** The calendar day of `at` in `timeZone`, as `YYYY-MM-DD`. */
export function calendarDay(at: Date, timeZone: string): string {
  const { year = 0, month = 0, day = 0 } = parts(at.getTime(), timeZone);
  return [year, month, day]
    .map((value, index) => String(value).padStart(index ? 2 : 4, '0'))
    .join('-');
}

/** The day before `day` (`YYYY-MM-DD`). */
export function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/** How far `timeZone`'s wall clock is ahead of UTC at the instant `at`, in milliseconds. */
function offset(at: number, timeZone: string): number {
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts(at, timeZone);
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(at / 1000) * 1000;
}

/**
 * The last moment of `day` (`YYYY-MM-DD`) in `timeZone`: an access "until 31.03.2027" lasts through that whole day
 * where the platform is. The zone's offset is taken at the end of the day itself, so a change to or from summer
 * time on that day is counted.
 */
export function endOfDay(day: string, timeZone: string): Date {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const nextMidnight = Date.UTC(year, month - 1, date + 1);
  const guess = nextMidnight - offset(nextMidnight, timeZone);
  return new Date(nextMidnight - offset(guess, timeZone) - 1);
}
