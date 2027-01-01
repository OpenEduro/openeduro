import { describe, expect, it } from 'vitest';
import { bookErrors, type BookValues } from './book-forms';

const VALUES: BookValues = {
  typeId: '7f1d6a52-4a3e-4f41-9d55-2b1c64a1e0b3',
  start: '2027-01-11T09:00:00.000Z',
  name: 'Ola Wilk',
  email: 'ola@example.com',
  answer: '',
  rules: true,
  terms: false,
  marketing: false,
};

describe('bookErrors (mockup BookingPage)', () => {
  it('takes a time, a name, an email and the terms of cancelling', () => {
    expect(bookErrors(VALUES, { legal: false })).toEqual({});
  });

  it('asks for the documents only where the creator has them', () => {
    expect(bookErrors(VALUES, { legal: true })).toEqual({ terms: { key: 'terms' } });
    expect(bookErrors({ ...VALUES, terms: true }, { legal: true })).toEqual({});
  });

  it('names everything missing or wrong', () => {
    expect(
      bookErrors({ ...VALUES, start: '', name: ' ', email: '', rules: false }, { legal: false }),
    ).toEqual({
      start: { key: 'start' },
      name: { key: 'required' },
      email: { key: 'required' },
      rules: { key: 'rules' },
    });
    expect(
      bookErrors(
        { ...VALUES, name: 'O', email: 'ola@', answer: 'x'.repeat(501) },
        { legal: false },
      ),
    ).toEqual({
      name: { key: 'minLength', values: { min: 2 } },
      email: { key: 'email' },
      answer: { key: 'maxLength', values: { max: 500 } },
    });
    expect(bookErrors({ ...VALUES, name: 'O'.repeat(81) }, { legal: false }).name).toEqual({
      key: 'maxLength',
      values: { max: 80 },
    });
  });
});
