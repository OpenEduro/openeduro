import { describe, expect, it } from 'vitest';
import { calendarFile } from '../src/index';

const meeting = {
  bookingId: 'abc',
  sequence: 2,
  startsAt: new Date('2027-01-11T08:00:00Z'),
  endsAt: new Date('2027-01-11T09:00:00Z'),
  title: 'Konsultacja; 1:1, z Anną',
  description: 'https://meet.example.com/anna\nDo zobaczenia',
  location: 'ul. Długa 1, Kraków',
  canceled: false,
  now: new Date('2027-01-10T12:00:00Z'),
};

describe('calendarFile', () => {
  it('describes the meeting in UTC with its own id and version', () => {
    const lines = calendarFile(meeting).split('\r\n');
    expect(lines).toEqual(
      expect.arrayContaining([
        'METHOD:PUBLISH',
        'UID:abc@openeduro',
        'SEQUENCE:2',
        'DTSTART:20270111T080000Z',
        'DTEND:20270111T090000Z',
        'SUMMARY:Konsultacja\\; 1:1\\, z Anną',
        'DESCRIPTION:https://meet.example.com/anna\\nDo zobaczenia',
        'STATUS:CONFIRMED',
      ]),
    );
  });

  it('takes a cancelled meeting out of the calendar', () => {
    const file = calendarFile({ ...meeting, canceled: true });
    expect(file).toContain('METHOD:CANCEL\r\n');
    expect(file).toContain('STATUS:CANCELLED\r\n');
  });

  it('folds long lines to 75 bytes without breaking a character, and lets nothing add a line', () => {
    const title = 'ż'.repeat(100);
    const file = calendarFile({ ...meeting, title, location: 'a\r\nATTENDEE:x\u0007' });
    for (const line of file.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(file.replaceAll('\r\n ', '')).toContain(`SUMMARY:${title}\r\n`);
    expect(file).not.toMatch(/^ATTENDEE/m);
    expect(file).not.toContain('\u0007');
  });
});
