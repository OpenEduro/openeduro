import { describe, expect, it } from 'vitest';
import { senderAddress, teamAlertsEmail, unsubscribeHeaders } from '../src/index';

describe('the sender of an email (ADR 0028: student emails carry the platform name)', () => {
  it("keeps the installation's sender without a name, and puts a platform's name before its address", () => {
    expect(senderAddress('OpenEduro <no-reply@example.com>')).toEqual({
      name: 'OpenEduro',
      address: 'no-reply@example.com',
    });
    expect(senderAddress('no-reply@example.com', 'Akademia Anny')).toEqual({
      name: 'Akademia Anny',
      address: 'no-reply@example.com',
    });
    expect(senderAddress('OpenEduro <no-reply@example.com>', 'Akademia Anny')).toEqual({
      name: 'Akademia Anny',
      address: 'no-reply@example.com',
    });
  });

  it('never lets a name break the header: line breaks and angle brackets are dropped', () => {
    expect(senderAddress('a@example.com', 'Evil\r\nBcc: x@example.com <y>').name).toBe(
      'Evil Bcc: x@example.com y',
    );
  });
});

describe('marketing and team emails (ADR 0054)', () => {
  it('offers the mail client its own way out', () => {
    expect(unsubscribeHeaders('https://anna.example.com/learn/api/unsubscribe?notice=1')).toEqual({
      'List-Unsubscribe': '<https://anna.example.com/learn/api/unsubscribe?notice=1>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(() => unsubscribeHeaders('x>\r\nBcc: a@b.c')).toThrow();
  });

  it('tells the team by what was to be told, everybody counted', () => {
    const base = { locale: 'pl' as const, to: 'a@example.com', platform: 'Akademia Anny' };
    const person = (name: string) => ({ name, url: 'https://app.example.com/admin/students/1' });
    const one = teamAlertsEmail({
      ...base,
      alerts: [{ text: 'Zadzwoń', person: person('Ola\n- Fałszywa') }],
    });
    expect(one.subject).toBe('Ola - Fałszywa — powiadomienie z lejka (Akademia Anny)');
    expect(one.text).toContain(
      'Zadzwoń\n- Ola - Fałszywa: https://app.example.com/admin/students/1',
    );
    const many = teamAlertsEmail({
      ...base,
      alerts: [
        { text: 'Zadzwoń', person: person('Ola') },
        { text: 'Napisz', person: null },
        { text: 'Zadzwoń', person: person('Jan') },
      ],
    });
    expect(many.subject).toBe('3 powiadomienia z lejków (Akademia Anny)');
    expect(many.text).toContain('Napisz\n- Osoba bez konta');
    expect(many.text).toContain('Zadzwoń\n- Ola: ');
  });
});
