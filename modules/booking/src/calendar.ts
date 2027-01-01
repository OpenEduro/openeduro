/** A meeting as a calendar file (`.ics`, RFC 5545), for emails and "Dodaj do kalendarza". */
export interface CalendarMeeting {
  /** The same for every version of one meeting, so calendars replace it. */
  bookingId: string;
  /** Grows with every change. */
  sequence: number;
  startsAt: Date;
  endsAt: Date;
  title: string;
  description: string;
  location: string;
  canceled: boolean;
  now: Date;
}

const stamp = (at: Date) => at.toISOString().replace(/[-:]|\.\d{3}/g, '');

const text = (value: string) =>
  value
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\r\n|\r|\n/g, '\\n')
    // Any other control character would break the file.
    .replace(/\p{Cc}/gu, ' ');

/** Lines longer than 75 bytes go on in the next one, never inside a character. */
function folded(line: string): string {
  const parts: string[] = [];
  let part = '';
  for (const character of line) {
    // Every next line starts with a space, which counts too.
    const limit = parts.length === 0 ? 75 : 74;
    if (Buffer.byteLength(part + character) > limit) {
      parts.push(part);
      part = '';
    }
    part += character;
  }
  return [...parts, part].join('\r\n ');
}

export function calendarFile(meeting: CalendarMeeting): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OpenEduro//Booking//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${meeting.canceled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${meeting.bookingId}@openeduro`,
    `SEQUENCE:${meeting.sequence}`,
    `DTSTAMP:${stamp(meeting.now)}`,
    `DTSTART:${stamp(meeting.startsAt)}`,
    `DTEND:${stamp(meeting.endsAt)}`,
    `SUMMARY:${text(meeting.title)}`,
    `DESCRIPTION:${text(meeting.description)}`,
    `LOCATION:${text(meeting.location)}`,
    `STATUS:${meeting.canceled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(folded).join('\r\n')}\r\n`;
}
