import { AVAILABILITY_SCHEMA, BookingError, MEETING_TYPE_SCHEMA } from '@openeduro/booking';
import { describe, expect, it } from 'vitest';
import {
  availabilityErrors,
  availabilityPayload,
  availabilityValues,
  bookingBadge,
  bookingListHref,
  bookingListParams,
  bookingNotice,
  meetingTypeErrors,
  meetingTypePayload,
  meetingTypeValues,
  meetingWhen,
  newRange,
  timeZoneLabel,
} from './booking-forms';

describe('the list of bookings in the address', () => {
  it('reads a tab, a search and a page, and starts with the upcoming ones', () => {
    expect(bookingListParams({})).toEqual({ tab: 'upcoming', query: '', page: 1 });
    expect(bookingListParams({ tab: 'past', q: ' Iga ', page: '3' })).toEqual({
      tab: 'past',
      query: 'Iga',
      page: 3,
    });
    expect(bookingListParams({ tab: 'other', page: '-1' }).tab).toBe('upcoming');
  });

  it('writes only what differs from the start', () => {
    expect(bookingListHref({ tab: 'upcoming', query: '', page: 1 })).toBe('/admin/bookings');
    expect(bookingListHref({ tab: 'canceled', query: 'iga', page: 2 })).toBe(
      '/admin/bookings?tab=canceled&q=iga&page=2',
    );
  });
});

describe('bookingBadge', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  const booking = {
    status: 'confirmed' as const,
    awaits: null,
    endsAt: new Date('2027-01-11T10:00:00Z'),
    movedAt: null,
    orderId: null,
  };
  it('tells a meeting by what became of it', () => {
    expect(bookingBadge(booking, now)).toBe('confirmed');
    expect(bookingBadge({ ...booking, orderId: 'order' }, now)).toBe('paid');
    expect(bookingBadge({ ...booking, movedAt: now, orderId: 'order' }, now)).toBe('moved');
    expect(bookingBadge({ ...booking, endsAt: now, movedAt: now }, now)).toBe('done');
    expect(bookingBadge({ ...booking, status: 'held', awaits: 'payment' }, now)).toBe('awaiting');
    expect(bookingBadge({ ...booking, status: 'held', awaits: 'email' }, now)).toBe('held');
    expect(bookingBadge({ ...booking, status: 'canceled' }, now)).toBe('canceled');
  });
});

describe('times of a meeting', () => {
  it('shows a moment in the time zone asked for', () => {
    const at = new Date('2027-01-11T09:00:00Z');
    expect(meetingWhen(at, 'pl', 'Europe/Warsaw')).toContain('10:00');
    expect(meetingWhen(at, 'pl', 'Europe/London')).toContain('09:00');
  });

  it('names a time zone with its distance from UTC at that moment', () => {
    const name = (day: string) => timeZoneLabel('Europe/Warsaw', 'en', new Date(day));
    expect(name('2027-01-11T09:00:00Z')).toBe('Europe/Warsaw (UTC+1)');
    expect(name('2027-07-11T09:00:00Z')).toBe('Europe/Warsaw (UTC+2)');
  });
});

describe('the open hours', () => {
  const values = (ranges: [string, string][], daysOff: [string, string][] = []) => ({
    days: [ranges.map(([from, to]) => newRange(from, to)), [], [], [], [], [], []],
    daysOff: daysOff.map(([from, to]) => newRange(from, to)),
  });
  const keysOf = (form: ReturnType<typeof values>) =>
    Object.values(availabilityErrors(form)).map(({ key }) => key);

  it('keeps several ranges a day, and a day off without an end is one day', () => {
    const form = values(
      [
        ['09:00', '12:00'],
        ['13:00', '17:00'],
      ],
      [['2027-02-01', '']],
    );
    expect(availabilityErrors(form)).toEqual({});
    const payload = availabilityPayload(form, 2);
    expect(AVAILABILITY_SCHEMA.safeParse(payload).success).toBe(true);
    expect(payload).toEqual({
      revision: 2,
      weekly: [
        { day: 1, from: '09:00', to: '12:00' },
        { day: 1, from: '13:00', to: '17:00' },
      ],
      daysOff: [{ from: '2027-02-01', to: '2027-02-01' }],
    });
    const again = availabilityValues({ weekly: payload.weekly, daysOff: payload.daysOff });
    expect(again.days.map((day) => day.length)).toEqual([2, 0, 0, 0, 0, 0, 0]);
  });

  it('names a missing end, one before its start and two that meet', () => {
    expect(keysOf(values([['09:00', '']]))).toEqual(['required']);
    expect(keysOf(values([['12:00', '09:00']]))).toEqual(['timeEnd']);
    expect(
      keysOf(
        values([
          ['09:00', '12:00'],
          ['11:00', '13:00'],
        ]),
      ),
    ).toEqual(['overlap']);
    expect(keysOf(values([], [['2027-02-03', '2027-02-01']]))).toEqual(['dateEnd']);
    expect(keysOf(values([], [['', '']]))).toEqual(['required']);
  });
});

describe('a meeting type', () => {
  const values = {
    ...meetingTypeValues(null, 'EUR'),
    name: 'Konsultacja 1:1',
    price: '350',
    link: 'https://meet.example.com/anna',
  };

  it('starts with an hour online and the terms of the mockup', () => {
    expect(meetingTypeValues(null, 'EUR')).toMatchObject({
      minutes: 60,
      currency: 'EUR',
      bufferMinutes: '15',
      noticeHours: '24',
      cancelHours: '24',
      place: 'online',
    });
  });

  it('builds what the module takes, with the details of the chosen place', () => {
    expect(meetingTypeErrors(values)).toEqual({});
    const payload = meetingTypePayload({ ...values, address: 'ul. Długa 5, Warszawa' });
    expect(MEETING_TYPE_SCHEMA.safeParse(payload).success).toBe(true);
    expect(payload).toMatchObject({
      price: { amount: 35_000, currency: 'EUR' },
      placeDetails: 'https://meet.example.com/anna',
    });
    const onsite = { ...values, place: 'onsite' as const, address: 'ul. Długa 5, Warszawa' };
    expect(meetingTypePayload(onsite).placeDetails).toBe('ul. Długa 5, Warszawa');
  });

  it('asks for no details where a service makes the link', () => {
    expect(meetingTypeValues(null, 'PLN', 'meet').place).toBe('meet');
    for (const place of ['meet', 'zoom'] as const) {
      const made = { ...values, place, address: 'ul. Długa 5, Warszawa' };
      expect(meetingTypeErrors({ ...made, link: '' })).toEqual({});
      expect(meetingTypePayload(made)).toMatchObject({ place, placeDetails: '' });
      expect(MEETING_TYPE_SCHEMA.safeParse(meetingTypePayload(made)).success).toBe(true);
    }
  });

  it('asks for what is missing and names what is wrong', () => {
    const empty = { ...values, name: '', price: '', link: '', bufferMinutes: '' };
    expect(meetingTypeErrors(empty)).toEqual({
      name: { key: 'required' },
      price: { key: 'required' },
      link: { key: 'required' },
      bufferMinutes: { key: 'required' },
    });
    expect(
      meetingTypeErrors({
        ...values,
        name: 'AB',
        price: 'dużo',
        link: 'http://meet.example.com',
        bufferMinutes: '121',
        noticeHours: '1,5',
        cancelHours: 'doba',
        question: 'x'.repeat(501),
      }),
    ).toEqual({
      name: { key: 'minLength', values: { min: 3 } },
      price: { key: 'price' },
      link: { key: 'link' },
      bufferMinutes: { key: 'valueMax', values: { max: 120 } },
      noticeHours: { key: 'integer' },
      cancelHours: { key: 'number' },
      question: { key: 'maxLength', values: { max: 500, count: 501 } },
    });
    expect(meetingTypeErrors({ ...values, place: 'onsite' }).address).toEqual({ key: 'required' });
  });
});

describe('bookingNotice', () => {
  it('turns a refusal into its message and hides everything else', () => {
    expect(bookingNotice(new BookingError('slot-taken'))).toBe('slotTaken');
    expect(bookingNotice(new BookingError('wrong-price'))).toBe('conflict');
    expect(bookingNotice(new BookingError('not-connected'))).toBe('notConnected');
    expect(bookingNotice(new Error('boom'))).toBe('unexpected');
  });
});
