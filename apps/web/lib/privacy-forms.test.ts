import { describe, expect, it } from 'vitest';
import { deletionErrors } from './privacy-forms';

describe('deletionErrors (mockup DataPrivacy, "Usuń konto")', () => {
  it('accepts the exact platform name and the acknowledgement', () => {
    expect(
      deletionErrors({ confirmName: 'Akademia Anny', acknowledged: true }, 'Akademia Anny'),
    ).toEqual({});
  });

  it('ignores surrounding spaces but not a different name', () => {
    expect(
      deletionErrors({ confirmName: '  Akademia Anny ', acknowledged: true }, 'Akademia Anny'),
    ).toEqual({});
    expect(
      deletionErrors({ confirmName: 'akademia anny', acknowledged: true }, 'Akademia Anny'),
    ).toEqual({ confirmName: { key: 'nameMismatch' } });
  });

  it('asks for the name and the acknowledgement when missing', () => {
    expect(deletionErrors({ confirmName: '', acknowledged: false }, 'Akademia Anny')).toEqual({
      confirmName: { key: 'required' },
      acknowledged: { key: 'acknowledge' },
    });
  });
});
