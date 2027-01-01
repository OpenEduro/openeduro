import { defaultCertificate } from '@openeduro/certificates/rules';
import { describe, expect, it } from 'vitest';
import {
  certificateErrors,
  certificateNotice,
  certificatePayload,
  certificateValues,
  issueErrors,
  linkedInUrl,
  numberError,
  revokeErrors,
  wholeNameError,
} from './certificate-forms';

const settings = defaultCertificate({
  title: 'Pewność siebie w pracy',
  issuer: 'Akademia Anny',
  signer: 'Anna Kowalska',
});

describe('the certificate’s form (mockup CertificateEditor)', () => {
  it('sends back what it loaded', () => {
    const values = certificateValues({ ...settings, validMonths: 24 });
    expect(certificateErrors(values)).toEqual({});
    expect(certificatePayload(values, 3)).toEqual({ ...settings, validMonths: 24, revision: 3 });
    expect(certificatePayload({ ...values, validity: 'always' }, 3).validMonths).toBeNull();
  });

  it('names what is wrong in each field', () => {
    const values = certificateValues(settings);
    expect(
      certificateErrors({
        ...values,
        heading: 'a'.repeat(61),
        issuer: ' ',
        prefix: 'psp',
        validity: 'months',
        months: '121',
      }),
    ).toEqual({
      heading: { key: 'tooLong', values: { max: 60 } },
      issuer: { key: 'required' },
      prefix: { key: 'prefix' },
      months: { key: 'months' },
    });
    for (const months of ['', '0', '1,5', 'rok']) {
      expect(certificateErrors({ ...values, validity: 'months', months }).months).toBeDefined();
      expect(certificateErrors({ ...values, months }).months).toBeUndefined();
    }
  });
});

describe('the dialogs of CertificatesIssued', () => {
  it('ask for a name and a confirmation only once the server did', () => {
    const values = { email: 'ola@example.com', name: '', anyway: false };
    expect(issueErrors(values, { name: false, anyway: false })).toEqual({});
    expect(issueErrors(values, { name: true, anyway: true })).toEqual({
      name: { key: 'required' },
      anyway: { key: 'confirmAnyway' },
    });
    expect(issueErrors({ ...values, email: 'ola' }, { name: false, anyway: false })).toEqual({
      email: { key: 'email' },
    });
  });

  it('take a reason, a description of another one, and the confirmation', () => {
    expect(revokeErrors({ reason: '', note: '', understood: false })).toEqual({
      reason: { key: 'reason' },
      understood: { key: 'confirm' },
    });
    expect(revokeErrors({ reason: 'refund', note: '', understood: true })).toEqual({});
    expect(revokeErrors({ reason: 'other', note: 'abc', understood: true })).toEqual({
      note: { key: 'tooShort', values: { min: 5 } },
    });
  });

  it('say why the module refused', () => {
    const refusal = Object.assign(new Error(), { name: 'CertificateError', code: 'revoked' });
    expect(certificateNotice(refusal)).toBe('revoked');
    expect(certificateNotice(new Error('boom'))).toBe('unexpected');
  });
});

describe('the student’s certificate', () => {
  it('needs a whole name', () => {
    expect(wholeNameError('Ola Nowak', 'ola@example.com')).toBeUndefined();
    expect(wholeNameError('ola', 'ola@example.com')).toEqual({ key: 'wholeName' });
    expect(wholeNameError('', 'ola@example.com')).toEqual({ key: 'required' });
  });

  it('is found by a number typed in small letters', () => {
    expect(numberError(' psp-2027-000001 ')).toBeUndefined();
    expect(numberError('2027')).toEqual({ key: 'number' });
    expect(numberError('')).toEqual({ key: 'required' });
  });

  it('fills in LinkedIn’s form', () => {
    const url = new URL(
      linkedInUrl(
        {
          courseTitle: 'Kurs & praca',
          issuer: 'Akademia Anny',
          issuedOn: '2027-01-09',
          expiresOn: '2028-01-09',
          number: 'PSP-2027-000001',
        },
        'https://anna.example.com/c/AB',
      ),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      startTask: 'CERTIFICATION_NAME',
      name: 'Kurs & praca',
      organizationName: 'Akademia Anny',
      issueYear: '2027',
      issueMonth: '1',
      expirationYear: '2028',
      expirationMonth: '1',
      certUrl: 'https://anna.example.com/c/AB',
      certId: 'PSP-2027-000001',
    });
  });
});
