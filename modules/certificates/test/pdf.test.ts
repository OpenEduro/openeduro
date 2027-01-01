import { describe, expect, it } from 'vitest';
import { certificatePdf } from '../src/pdf';
import { CERTIFICATE_TEMPLATES } from '../src/rules';
import { certificateTexts, type CertificateContent } from '../src/texts';

const CONTENT: CertificateContent = {
  language: 'pl',
  name: 'Łucja Żółć-Wiśniewska',
  heading: 'Pewność siebie w pracy',
  courseTitle: 'Pewność siebie w pracy',
  issuer: 'Akademia Anny',
  signer: 'Anna Kowalska',
  number: 'PSP-2027-000187',
  issuedOn: '2027-12-01',
  expiresOn: null,
  verifyUrl: 'https://anna.example.com/c/7KQ2ABCD7KQ2ABCD',
};

describe('the words of a certificate', () => {
  it("are in the course's language", () => {
    expect(certificateTexts(CONTENT)).toMatchObject({
      completed: 'za ukończenie kursu „Pewność siebie w pracy” · 1 grudnia 2027',
      number: 'Nr PSP-2027-000187',
      validity: 'bez terminu ważności',
      verify: 'weryfikacja: anna.example.com/c/7KQ2ABCD7KQ2ABCD',
    });
    expect(certificateTexts({ ...CONTENT, language: 'en', expiresOn: '2028-12-01' })).toMatchObject(
      {
        completed: 'for completing the course “Pewność siebie w pracy” · 1 December 2027',
        validity: 'valid until 1 December 2028',
      },
    );
  });
});

describe('the PDF', () => {
  it.each(CERTIFICATE_TEMPLATES)('is one page in the template %s', async (template) => {
    const pdf = await certificatePdf({ ...CONTENT, template, color: '#4F46E5' });
    const source = pdf.toString('latin1');
    expect(source.startsWith('%PDF-1.7')).toBe(true);
    expect(source.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(source).toContain('/Lang (pl)');
  });

  it('keeps the longest texts on its page', async () => {
    const pdf = await certificatePdf({
      ...CONTENT,
      template: 'classic',
      color: '#4F46E5',
      heading: 'W'.repeat(60),
      name: 'Maksymiliana '.repeat(7).trim(),
      courseTitle: 'Długi tytuł kursu '.repeat(6).trim(),
      issuer: 'Akademia '.repeat(8).trim(),
      signer: 'Anna '.repeat(16).trim(),
    });
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});
