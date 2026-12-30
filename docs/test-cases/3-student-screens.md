# Test cases — 3 Student and public screens

Manual checks for PLAN item 3 "Student and public screens" (ADR 0041): the catalogue, product pages, the 404 page, and the student's purchases and account.

**Preconditions:**

- `pnpm db:migrate`, `pnpm db:seed:qa`, the worker restarted, Mailpit running, Stripe in test mode as in `3-payments.md`.
- Student area: `http://akademia-anny.localhost:3000`.
- A course sold in 3 installments and bought by a student (TC-3-INS-02 leaves an unpaid installment).

## TC-3-STU-01 — The catalogue

**Mockup:** `Storefront` (without the photo, headline and number of students, ADR 0041)

**Steps:**

1. Archive the platform's page at `/`, if there is one, and open the student area's address.
2. Press each filter; move between pages of the list; read an item on promotion and a free one.
3. Publish a page at `/` in the panel and open the address again.
4. Repeat 1–2 at 390 px, with the keyboard only, in the dark theme and in English.

**Expected result:**

- (1) "Kursy i produkty" opens in the platform's colour, with its logo and name, newest items first. Hidden, private and draft items are absent.
- (2) The numbers in the filters match the lists. The promotion shows both prices; the free item says so in words.
- (3) The published page opens instead; the catalogue stays at `/courses`.
- (4) No sideways scrolling, a visible focus, every text of the app translated.

## TC-3-STU-02 — A product page and the cart

**Mockup:** `Storefront`, `Checkout`, `ThankYou`

**Steps:**

1. Open a course with a cover, a long description, a promotion with an end date, and installments; then an ebook and a bundle.
2. Press "Kup", pay, and go on from the thank-you page.
3. Empty the cart and look at `/checkout`.
4. Send the course's address to yourself in a messenger that shows previews (needs a public address).

**Expected result:**

- (1) The title comes before the price on a phone; beside it on a desktop. The program shows titles and kinds of lessons, never their contents; the ebook names no file.
- (2) The item is in the cart at the price shown; the footer names the seller. The new purchase is under Zakupy.
- (3) "Zobacz kursy i produkty" leads to the catalogue.
- (4) The preview shows the title, description and cover.

## TC-3-STU-03 — The 404 page

**Mockup:** `NotFound`

**Steps:** open `/courses/nie-ma`, `/nie-ma` and `/learn/nie/ma` on the platform's address, in both languages and themes.

**Expected result:** "Nie znaleźliśmy tej strony" under the platform's name, with "Zobacz kursy" and "Zaloguj się" that work. The tab's title names the platform.

## TC-3-STU-04 — Purchases

**Mockup:** `StudentPurchases` (without subscriptions and "Zmień kartę", ADR 0041)

**Steps:**

1. As a student with a paid, a refunded and an installment order, open Zakupy; search by title and for "zzz".
2. With Fakturownia connected, open an invoice; then with inFakt.
3. With an unpaid installment, press "Zapłać ratę" and pay with another card.

**Expected result:**

- (1) Amounts, dates and statuses match the panel's orders; an abandoned checkout is absent; "zzz" shows the "no results" state.
- (2) Fakturownia's document opens in a new tab; inFakt's has only its number, and the text says it came by email.
- (3) Stripe's own invoice page opens; after paying, the notice disappears.

## TC-3-STU-05 — Account settings

**Mockup:** `StudentAccount` (without notification switches; the marketing consent is in `3-legal-consents.md`)

**Steps:**

1. Change the name and the language, save.
2. Change the email; open the link from the message sent to the new address.
3. Set a password, sign out, sign in with it, and change it with a wrong and then the right current password.
4. Download your data and read the file.
5. Open the address as the platform's owner.

**Expected result:**

- (1) The page switches to the language; the menu shows the new name.
- (2) The emails carry the platform's brand. The old address works until the link is opened.
- (3) The wrong password is reported under its field.
- (4) Account, orders, courses with progress, products and comments; nothing the creator noted.
- (5) The panel's account screen opens instead.

## TC-3-STU-06 — Deleting the account

**Steps:**

1. As a student with an unfinished installment plan, look at "Usuń konto".
2. As a student with a paid order, a comment and a finished lesson, press "Usuń konto", type the word, send the link.
3. Open the link in a browser where nobody is signed in; then signed in; press "Zostaw konto"; open it again and confirm.
4. In the panel look at Kursanci, the course's comments and Zamówienia.
5. Repeat 2–3 with a student who also belongs to a second platform (enrol karolina@example.com of Studio Bartka in a course of Akademia Anny first).

**Expected result:**

- (1) An explanation instead of the button.
- (3) Without a session it asks to sign in. Nothing is deleted before the confirmation; afterwards the student is signed out and the link no longer works.
- (4) The student, the comment and the progress are gone; the order stays with the buyer's data.
- (5) The person can still sign in on the second platform, with everything there untouched.
