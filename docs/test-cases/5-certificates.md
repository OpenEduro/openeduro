# Certificates (PLAN Phase 5, ADR 0057)

Automated counterpart: `apps/web/e2e/certificates.spec.ts` and `modules/certificates/test`. Mockups: `CertificateEditor`, `CertificatesIssued`, `StudentCertificate`, `CertificateVerify`, `EmailCertificate`.

**Preconditions for all cases:** `pnpm db:migrate`, `pnpm dev` with the worker, the demo platform, a published course with one audio lesson and a student added to it.

## TC-5-CERT-01 — Look and copy of the tab

**Mockup:** `CertificateEditor`. Differs on purpose: "Wydawaj certyfikaty za ukończenie tego kursu" is switched on here.

1. Open the course's tab "Certyfikat". → The form is on the left, the certificate on the right; the heading is the course's title, the issuer the platform's name, the signer you.
2. Pick each template, type in each field. → The preview follows at once.
3. Choose a validity of 12 months. → The preview says until when a certificate issued today is valid.
4. Compare with the mockup in light and dark mode, on a computer and on a phone. → The certificate itself looks the same in both modes; on a phone it is under the form, and its text can be read.
5. Switch the panel to English. → No Polish text left, except the certificate, which is in the course's language.

## TC-5-CERT-02 — The PDF

1. Save and press "Pobierz przykładowy PDF" for each template. → One A4 page across, in the colours of the preview, with a QR code at the bottom right.
2. Set the heading and the signer to the longest texts the form takes. → Nothing runs into anything else or off the page.
3. Issue a certificate to "Żółć Gęślą-Jaźń" and download it as the student. → All Polish letters are right; the text can be selected and searched.
4. Print it. → Nothing is cut off at the edges.
5. Open it in a screen reader (or check its tags in Acrobat). → The title is a heading, the QR code has a description, the reading order is from top to bottom.

## TC-5-CERT-03 — From the last lesson to the email

**Mockup:** `EmailCertificate`

1. Switch certificates on, then complete the course as a student whose account has a first and last name. → Within a minute the student gets "Gratulacje! Twój certyfikat: …" with the number and both links.
2. Open the link to the certificate signed out. → The sign-in page comes first, then the certificate.
3. Open the email in Gmail and in Outlook, on a computer and on a phone. → The button and the brand colour are right.
4. Change the heading in the course's tab. → The issued certificate stays as it was.

## TC-5-CERT-04 — LinkedIn and the QR code

Needs an address that is not `localhost` for step 2.

1. As the student press "Dodaj do LinkedIn" with a LinkedIn account signed in. → LinkedIn's form opens in a new tab with the name, organization, dates, number and address filled in. Do not save it.
2. Read the QR code of a printed certificate and of one on a screen with an iPhone and an Android phone. → The verification page opens and shows the whole name.
3. Press "Kopiuj link weryfikacji" and paste it in another browser. → The same page.

## TC-5-CERT-05 — Verification

**Mockup:** `CertificateVerify`. Differs on purpose: a number shows initials, not the name.

1. Open `/c` on the platform's address. → The creator's colours, name and footer, with "Weryfikacja certyfikatu" in the footer.
2. Check a valid, a revoked, an expired and an unknown number. → Four answers that also differ without colours; the revoked one does not say why.
3. Check more than 30 numbers. → A message says to try again in an hour; the links of certificates still work.
4. Do step 2 with a keyboard and a screen reader only. → The answer is read out after "Sprawdź".

To see an expired one, change `expires_on` of a certificate in a local database.

## TC-5-CERT-06 — Without access, and without an account

1. End the student's access to the course. → Their home shows "Twoje certyfikaty" with the certificate, and the PDF downloads.
2. Delete the student's account (`/learn/account`). → The certificate's link and number both say "Nie znaleziono certyfikatu"; the next certificate gets the next number.

## TC-5-CERT-07 — The dialogs with a keyboard

**Mockup:** `CertificatesIssued`

1. Go through "Wydaj ręcznie", "Popraw imię i nazwisko" and "Odwołaj" with the keyboard only. → The focus starts inside, stays inside, goes to the first error after a failed save, and comes back to where the dialog was opened from.
2. Listen to the same with a screen reader. → The fields, their errors and the message after saving are read out.
3. Repeat in English. → No Polish text left.
