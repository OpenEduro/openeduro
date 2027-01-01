# 0057 — Certificates

- Status: Accepted
- Date: 2027-01-01
- Amends: 0025 and 0031 (templates a course starts from), 0027 (reserved page addresses)

## Context

After quizzes and assignments, Phase 5 brings the certificate for completing a course. The mockups are `CertificateEditor`, `CertificatesIssued`, `StudentCertificate`, `CertificateVerify` and `EmailCertificate`.

## Decision

The developer approved D1–D10 on 2027-01-01.

**When one is issued (D1).** For completing the whole program, which quizzes and assignments are part of. Each course issues by itself or only by hand. It is switched on in one place, the course's tab "Certyfikat"; the mockups also have a switch in the course's settings and in the quiz.

**Who completed the course before (D2).** They get nothing until the creator presses "Wydaj im certyfikaty". The creator can also issue one by hand, after a confirmation even to a student who did not finish.

**The name (D3).** Many accounts are made from an email alone and have no name. A certificate for such an account waits until the student types a first and last name. An account that never had a name gets it too. The creator corrects a typo on an issued certificate; its number, date and link stay.

**The look (D4).** Three templates: classic (a bar in the brand colour), minimal and warm. A4 across. The creator sets the heading, the issuer, the signer as text, the prefix and the validity. The other words are in the course's language and say that the certificate does not confirm a professional qualification.

**The PDF (D5).** Made when it is downloaded, never stored, with `pdfkit` (MIT). The fonts (Geist, OFL) travel with the module, because the fonts built into PDF have no Polish letters.

**Numbers (D6).** `PREFIX-YYYY-NNNNNN`. A counter per platform, prefix and year, locked until the certificate is saved; no number is used twice. Everything shown on a certificate is copied to it when it is issued, so later changes of the course or the settings do not touch it.

**Verification (D7).** The link and QR code carry a random code of 16 characters and show the whole name at `/c/<code>`. The typed number shows the status, the course, the dates and only the initials: numbers follow one another, so a name would let anyone list a platform's students. At most 30 numbers an hour from one address. Neither page is indexed.

**Revoking (D8).** With a reason from a list, which the student gets by email. It cannot be undone, but a new certificate can be issued. The public page says that the certificate was revoked, not why. A refund revokes nothing by itself.

**How long it lasts (D9).** A certificate works after the access ends and after the program changes. It is in the platform's export and the student's copy of their data. It is deleted with the student's account; its link and number are then "not found".

**Templates and copies (D10).** "Kurs z certyfikatem" (the video program, a module with an exam, the certificate switched on) in the new course form and in onboarding. A copy of a course copies the settings, not the issued certificates.

**Left out.** Own graphics, a logo, a scanned signature, electronic signatures, reminders before the expiry, one certificate for several courses, and a funnel block.

## Alternatives considered

- **A page printed to PDF by a headless browser.** The same HTML on the screen and on paper, but Chromium in the worker's image weighs hundreds of megabytes, which a self-hosted server feels.
- **PDFs kept in storage.** Every corrected name would leave an old file behind, and account deletion would have more to remove. Making one takes a fraction of a second.
- **The whole name by the number, as in the mockup.** Rejected for the reason in D7.

## Consequences

- `/c` is a reserved address: a creator's page already at `/c` is no longer shown and needs another address.
- The fonts cover Latin, with Polish, Turkish and Vietnamese letters, and Cyrillic. Names in Greek, Arabic or Chinese letters do not show in the PDF; the web page shows them.
- `pdfkit` is at 0.21: 0.22 came out the day this was written, and the repository waits before it takes a new version.
- Nothing issues a second certificate by itself, for instance after a revocation or an expiry. The creator does it by hand.
- A student can also complete a course because its last open lesson was deleted. No event tells about that, so the student shows up among those "Wydaj im certyfikaty" is for.
- The limit on checked numbers is kept per web process, like the other limits of public forms.
- The form that LinkedIn opens is filled in through its public address, which LinkedIn may change.
- The certificate says what the creator declares. OpenEduro does not check who the student is.
