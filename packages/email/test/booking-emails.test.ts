import { describe, expect, it } from 'vitest';
import {
  bookingCanceledEmail,
  bookingConfirmEmail,
  bookingEmail,
  teamBookingEmail,
  type EmailMeeting,
} from '../src/index';

const meeting: EmailMeeting = {
  title: 'Konsultacja <1:1>',
  minutes: 60,
  startsAt: new Date('2026-12-15T09:00:00Z'),
  endsAt: new Date('2026-12-15T10:00:00Z'),
  timeZone: 'Europe/Warsaw',
  place: 'online',
  placeDetails: 'https://meet.example.com/anna',
};
const base = {
  locale: 'pl',
  to: 'ola@example.com',
  brand: { platform: 'Akademia Anny', color: '#4F46E5', seller: null },
  name: 'Ola',
  meeting,
} as const;
const url = 'https://anna.example.com/learn/bookings';
const calendar = 'BEGIN:VCALENDAR';

describe('meetings (ADR 0058, mockup EmailBooking)', () => {
  const booked = { ...base, cancelHours: 24, position: null, url, calendar };

  it('tells the time by the client’s clock, the place and how to change it, with a calendar file', () => {
    const email = bookingEmail('confirmed', booked);
    expect(email.subject).toMatch(/^Potwierdzone: Konsultacja <1:1>, wt\.?, 15\.12,? 10:00$/);
    expect(email.html).toContain('Konsultacja &lt;1:1&gt; · 60 min');
    expect(email.text).toContain('wtorek, 15 grudnia 2026, 10:00–11:00 (Europe/Warsaw)');
    expect(email.text).toContain('Dołącz do spotkania: https://meet.example.com/anna');
    expect(email.text).toContain('do 24 godzin przed spotkaniem');
    expect(email.text).toContain(`Przełóż lub odwołaj: ${url}`);
    expect(email.calendar).toBe(calendar);
  });

  it('names the place on site, the meeting of a package, and another clock', () => {
    const email = bookingEmail('time', {
      ...booked,
      locale: 'en',
      meeting: {
        ...meeting,
        timeZone: 'Europe/London',
        place: 'onsite',
        placeDetails: 'Long St 1',
      },
      position: { number: 2, total: 3 },
    });
    expect(email.subject).toMatch(/^New time: /);
    expect(email.text).toContain('09:00–10:00 (Europe/London)');
    expect(email.text).toContain('Address: Long St 1');
    expect(email.text).toContain('Meeting 2 of 3 in your package.');
  });

  it('joins in Google Meet or Zoom, and says when the link comes later', () => {
    const at = (place: EmailMeeting['place'], placeDetails: string) =>
      bookingEmail('confirmed', { ...booked, meeting: { ...meeting, place, placeDetails } }).text;
    expect(at('meet', 'https://meet.google.com/abc')).toContain(
      'Dołącz w Google Meet: https://meet.google.com/abc',
    );
    expect(at('zoom', 'https://zoom.us/j/1')).toContain('Dołącz w Zoomie: https://zoom.us/j/1');
    expect(at('zoom', '')).toContain('Link do spotkania wyślemy w osobnym e-mailu.');
    expect(at('zoom', '')).not.toContain('Dołącz');
    const link = bookingEmail('link', {
      ...booked,
      meeting: { ...meeting, place: 'meet', placeDetails: 'https://meet.google.com/abc' },
    });
    expect(link.subject).toMatch(/^Link do spotkania: /);
    expect(link.text).toContain('https://meet.google.com/abc');
  });

  it('says what happens to the money of a cancelled one, without the link to join', () => {
    const canceled = (input: Partial<Parameters<typeof bookingCanceledEmail>[0]>) =>
      bookingCanceledEmail({
        ...base,
        by: 'team',
        reason: 'Choroba',
        money: 'refunded',
        url,
        calendar: null,
        ...input,
      });
    const email = canceled({});
    expect(email.text).toContain('Akademia Anny odwołuje to spotkanie.');
    expect(email.text).toContain('Powód: Choroba');
    expect(email.text).toContain('Zwracamy całą opłatę.');
    expect(email.text).not.toContain('meet.example.com');
    expect(email).not.toHaveProperty('calendar');
    expect(canceled({ by: 'client', reason: '', money: 'kept' }).text).toContain(
      'opłata za spotkanie nie wraca',
    );
    expect(canceled({ money: null }).text).not.toContain('opłat');
  });

  it('asks for a confirmation without a name or a link to the meeting', () => {
    const email = bookingConfirmEmail({ ...base, url: 'https://anna.example.com/booking/confirm' });
    expect(email.text).toContain('Cześć,\n');
    expect(email.text).not.toContain('meet.example.com');
    expect(email.text).toContain('Link działa 30 minut');
  });

  it('tells the team who and when, never the answer', () => {
    const team = {
      locale: 'pl',
      to: 'anna@example.com',
      platform: 'Akademia Anny',
      client: { name: 'Ola\nNowak', email: 'ola@example.com' },
      meeting,
      answered: true,
      refunded: false,
      linkMissing: false,
      url: 'https://app.example.com/admin/bookings',
      calendar,
    } as const;
    const email = teamBookingEmail('new', team);
    expect(email.subject).toMatch(/^Nowe spotkanie: Ola Nowak, .*\(Akademia Anny\)$/);
    expect(email.text).toContain('Ola Nowak <ola@example.com>');
    expect(email.text).toContain('Odpowiedź na Twoje pytanie jest w panelu.');
    const without = { ...team, linkMissing: true };
    expect(teamBookingEmail('new', without).text).toContain('nie ma jeszcze linku');
    const gone = teamBookingEmail('canceled', { ...team, client: null, refunded: true });
    expect(gone.subject).toContain('Osoba z usuniętym kontem');
    expect(gone.text).toContain('wraca do klienta');
  });
});
