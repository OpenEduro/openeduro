# Test cases — 3 Transactional emails

Manual checks for PLAN item 3 "Transactional emails" (ADR 0036). They cover the branded layout of every email to students, the new order confirmation, and delivery when SMTP fails. They focus on what e2e cannot judge well: how the emails look against the mockups and in real mail clients, the PL and EN copy, and real delivery.

**Preconditions:**

- As in `3-payments.md`: Stripe in test mode, the platform's Stripe account linked, and Mailpit on http://localhost:8025.
- `pnpm db:seed:qa` run (database `openeduro_qa`).
- Signed in as `anna@example.com` / `Demo12345!`.
- The platform has a brand colour and seller data (1.6b). One case removes them.

## TC-3-EM-01 — Course access email

**Mockup:** `EmailWelcome`

**Steps:**

1. Buy a course with access without a time limit, as a new student `marta@example.com`.
2. Open the access email in Mailpit; check the HTML, the text version and the "HTML Check" tab.
3. Enrol the student by hand in another course with access for 30 days.

**Expected result:**

- (1) One access email from "Akademia Anny".
- (2) The email matches the mockup:
  - the subject is "Masz dostęp: <course>";
  - the preheader is "Zaloguj się jednym kliknięciem…";
  - the header shows the platform's name in its brand colour;
  - the text says "Cześć Marta" and gives the access period;
  - the "Zacznij kurs" button is in the brand colour and signs the student in;
  - the footer shows the seller's name, the platform and the address, then "Wiadomość transakcyjna — dostajesz ją, bo masz konto na platformie Akademia Anny."
  - The text version has the same content and the link.
- (3) The email gives the access end date in the platform's time zone.

## TC-3-EM-02 — Product access email

**Mockup:** `EmailWelcome`

**Steps:**

1. Grant an ebook on its Buyers screen to a new email.
2. Claim a free product with double opt-in, and open the confirmation email.
3. Confirm the claim.

**Expected result:**

- (1) A product access email in the layout, with the product's own wording.
- (2) The confirmation email is in the layout, with one button per item.
- (3) The access email arrives.

## TC-3-EM-03 — Order confirmation

**Mockup:** `EmailReceipt`

**Steps:**

1. Buy a course with the coupon `JESIEN20` and add the cart's offer (an ebook). Ask for an invoice, with Fakturownia's stub or a real test account connected.
2. Buy a course in 3 installments; then wait for the second installment, or move the clock in Stripe's test clock.
3. Buy with a 100% coupon.
4. Disconnect the invoicing service and buy again without asking for an invoice.

**Expected result:**

- (1) Exactly one confirmation, whose subject carries the order number. It shows:
  - each item with its kind and its price after the coupon ("Kurs: …", "Produkt: …");
  - the sentence "Kod JESIEN20 obniżył cenę o …" under the table;
  - the total "w tym VAT" for a VAT payer;
  - "Faktura przyjdzie osobnym e-mailem od Fakturownia".
  - The service's own invoice email arrives separately.
  - The access emails arrive as in TC-3-EM-01.
- (2) The confirmation shows "Rata 1 z 3" and the total. The second installment sends no second confirmation.
- (3) A confirmation with a total of 0,00 zł.
- (4) No sentence about invoices.

## TC-3-EM-04 — Login link, password reset, verification

**Mockup:** `EmailLoginLink`

**Steps:**

1. On the student sign-in page, ask for a login link.
2. Ask for a password reset.
3. Sign up as a student with a password and open the verification email.
4. Repeat step 2 on a server with a public address (not `localhost`), and change the email address on the student's account there.

**Expected result:**

- (1) The email matches the mockup: "Twój link do logowania", "Link działa 15 minut i można go użyć tylko raz", and the "Zaloguj się" button.
- (2) and (3) Both emails are in the layout, each with one button.
- (4) Every email, also the one to the old address, has the platform's name as its sender and in its text, never OpenEduro's.
- Every link points to the platform's address.

## TC-3-EM-05 — No brand colour or seller data

**Steps:**

1. On Studio Bartka (no brand colour, no seller data), add a student to Kurs Bartka by hand, and ask for a login link as Karolina.

**Expected result:**

- The header and the buttons use the default accent.
- The footer shows only "Studio Bartka" and the transactional line, with no empty separators.

## TC-3-EM-06 — Mail clients and accessibility

**Steps:**

1. Send TC-3-EM-01 and TC-3-EM-03 to a real Gmail and an Outlook (web or desktop) mailbox, through a real SMTP server.
2. View them on a phone, and with images blocked.
3. Read one with a screen reader (VoiceOver).

**Expected result:**

- (1) and (2) The layout holds: at most 600 px, with no horizontal scrolling on a phone. Each button is a readable link, and nothing depends on images.
- (3) The language is read as Polish. The button reads as a link with its text, and the hidden preheader is not read twice.

## TC-3-EM-07 — English and escaping

**Steps:**

1. Set the student's language to EN; repeat TC-3-EM-01 and TC-3-EM-03.
2. Name a course `<b>Kurs & "test"</b>` and buy it.

**Expected result:**

- (1) Every text is in English, the transactional line included.
- (2) The title shows literally, never as bold, in both the HTML and the text version.

## TC-3-EM-08 — SMTP down

**Steps:**

1. Stop Mailpit (`docker compose stop mailpit`); buy a course.
2. Look at the worker's log; start Mailpit again.

**Expected result:**

- (1) The purchase succeeds. The worker logs a failed send with only the SMTP error code, never the address.
- (2) After the retry, the confirmation and the access email each arrive once.
