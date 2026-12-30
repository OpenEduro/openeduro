import { describe, expect, it } from 'vitest';
import { agreementOf, legalErrors } from './legal-forms';

describe('the legal links in forms (ADR 0042)', () => {
  it('names only the documents the creator set', () => {
    const terms = { document: 'terms' as const, url: 'https://a.pl/r' };
    const privacy = { document: 'privacy' as const, url: 'https://a.pl/p' };
    expect(agreementOf([])).toBeNull();
    expect(agreementOf([terms])).toBe('terms');
    expect(agreementOf([privacy])).toBe('privacy');
    expect(agreementOf([terms, privacy])).toBe('both');
  });

  it('takes an https address, a page path or nothing', () => {
    expect(legalErrors({ terms: '', privacy: ' /polityka ' })).toEqual({});
    expect(
      legalErrors({ terms: 'http://a.pl', privacy: `https://a.pl/${'x'.repeat(500)}` }),
    ).toEqual({
      terms: { key: 'address' },
      privacy: { key: 'tooLong', values: { max: 500 } },
    });
  });
});
