# Test cases — Full manual regression with the QA seed

One run through the whole app by hand, on data that `pnpm db:seed:qa` creates, so no case starts with "create two courses and a coupon first". This file:

- sets up the environment once;
- lists the seeded data (accounts, courses, products, coupons, pages);
- gives a **smoke run** (about an hour) and the **full run** order over the per-item files in this folder;
- adds cross-module cases `TC-REG-*` that no single item's file covers;
- ends with a results sheet.

The per-item files (`1.2b-auth-screens.md`, `3-coupons.md`, …) stay the source of their own cases. Where they say "a priced course" or "a product", use the seeded one named in the full run's table.

## Setup

**Once per run.** The QA data goes in its own database, so the development database stays as it is.

1. `.env` from `.env.example`, with `PLATFORM_DOMAIN=localhost:3000`. The QA seed has two platforms, so a student area is reached only through its subdomain (`http://akademia-anny.localhost:3000/learn`, `http://studio-bartka.localhost:3000/learn`). `http://localhost:3000/learn` serves a platform only when it is the installation's only one.
2. A fresh database of its own, `openeduro_qa`, so the development database `openeduro` keeps its data:
   1. `docker compose up -d --wait`, then
      `docker compose exec postgres psql -U openeduro -d postgres -c 'drop database if exists openeduro_qa with (force)' -c 'create database openeduro_qa'`.
   2. In the shell you run every later command from (step 3 and `pnpm dev` in step 5), point both connections at it: export `DATABASE_URL` and `DATABASE_ADMIN_URL` with the values from `.env`, the database name changed from `openeduro` to `openeduro_qa`. Variables already in the environment win over `.env`, so `.env` stays as it is.
   3. Back to development: a new shell, or `unset DATABASE_URL DATABASE_ADMIN_URL`.
3. `pnpm db:migrate`, `pnpm storage:setup`, `pnpm db:seed:qa`. The seed prints the accounts. Running it again adds nothing. To start a run over, repeat step 2.1 and this step.
4. Stripe in test mode, as in `3-payments.md`: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, and `STRIPE_WEBHOOK_SECRET` from `stripe listen --forward-connect-to localhost:3000/api/webhooks/stripe`. Then link Anna's Stripe account in Ustawienia › Płatności (TC-3-PAY-01). The seed links no Stripe account: that needs your keys.
5. `pnpm dev` (web, worker, Mailpit on http://localhost:8025). Use a Chromium-based browser and Firefox; a private window per account.
6. Optional: an invoicing service sandbox for `3-invoicing.md` (inFakt, Fakturownia or wFirma), and a Bunny library for the Bunny cases of `2.2-video-files.md`. Without them, mark those cases "N/A".

**Stripe test cards:** `4242 4242 4242 4242` (paid), `4000 0025 0000 3155` (asks for 3-D Secure), `4000 0000 0000 0002` (declined). Any future expiry date, any CVC.

**Cases that need a different database:** the onboarding (`1.6a`, `1.6b` except 05), and every case that asks for "an empty database" or "a fresh `pnpm db:seed`" (`1.7`, `1.8`, `2.0`). Run them after the QA run, on `openeduro_qa` reset as in step 2, migrated, and seeded with `pnpm db:seed` only.

**Adding to a cart by address:** `/checkout?add=course:<slug>` or `/checkout?add=product:<slug>` on the platform's address, e.g. `http://akademia-anny.localhost:3000/checkout?add=course:nawyki-w-30-dni`.

## Seeded data

All accounts use the password **`Demo12345!`**. "Seeding" below means the moment `pnpm db:seed:qa` first ran.

| Account              | Role                                                                                                                | Platform                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| anna@example.com     | owner                                                                                                               | Akademia Anny (`akademia-anny`) |
| tomasz@example.com   | student: Nawyki w 30 dni (2 of 6 lessons done, one comment), Grupa mentoringowa (access ends 30 days after seeding) | Akademia Anny                   |
| ewa@example.com      | student: Poranna rutyna, no progress; on the `VIP100` list                                                          | Akademia Anny                   |
| jan@example.com      | student with no course and no product                                                                               | Akademia Anny                   |
| ola@example.com      | student with "E-book: Nawyki" given by hand, no course                                                              | Akademia Anny                   |
| bartek@example.com   | owner                                                                                                               | Studio Bartka (`studio-bartka`) |
| karolina@example.com | student: Kurs Bartka                                                                                                | Studio Bartka                   |

**Courses of Akademia Anny:**

| Course                                    | State                      | Price                 | What it is for                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------- | -------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nawyki w 30 dni (`nawyki-w-30-dni`)       | published, public          | 199 zł (was 299 zł)   | Module "Start": "Witaj w kursie" (text, free preview), "Jak działa nawyk" (video, **no video uploaded**: upload one for TC-2.2-01), "Medytacja na start" (audio, 10 s of silence), "Materiały do pobrania" (text + `plan-nawykow.pdf`). Module "Tydzień 2": "Plan tygodnia" (text, opens 7 days after enrolment), "Podsumowanie" (text, opens 30 days after seeding). Offers: the e-book for 29 zł, Poranna rutyna for 59 zł |
| Poranna rutyna (`poranna-rutyna`)         | published, public          | 99 zł, 3 installments | 2 text lessons; access 365 days, capacity 50                                                                                                                                                                                                                                                                                                                                                                                 |
| Habits in English (`habits-in-english`)   | published, public, English | 49 EUR                | a second currency                                                                                                                                                                                                                                                                                                                                                                                                            |
| Grupa mentoringowa (`grupa-mentoringowa`) | published, private         | not for sale          | students only by hand                                                                                                                                                                                                                                                                                                                                                                                                        |
| Szkic kursu (`szkic-kursu`)               | draft                      | none                  | an empty text lesson "Pusta lekcja": publishing is refused                                                                                                                                                                                                                                                                                                                                                                   |

**Products of Akademia Anny:**

| Product                                             | State                                                | Price               | Notes                                        |
| --------------------------------------------------- | ---------------------------------------------------- | ------------------- | -------------------------------------------- |
| E-book: Nawyki (`ebook-nawyki`)                     | active                                               | 49 zł               | one PDF                                      |
| Checklista poranna (`checklista-poranna`)           | active, lead magnet                                  | 0 zł                | free claim with an emailed confirmation      |
| Pakiet: kurs + e-book (`pakiet-nawyki`)             | active, bundle                                       | 229 zł (was 248 zł) | Nawyki w 30 dni + the e-book                 |
| Kalendarz nawyków 2026 (`kalendarz-2026`)           | active, sale ended the day before seeding            | 39 zł               | not for sale                                 |
| Audiobook (szkic) (`audiobook-szkic`)               | draft                                                | 59 zł               | no file                                      |
| Warsztat: planowanie tygodnia (`warsztat-promocja`) | active, promo from the day before seeding for 7 days | 59 zł (was 99 zł)   | a cover and a long description               |
| Poradnik 2025 (archiwum) (`poradnik-archiwum`)      | active, archived                                     | 29 zł               | shown only under the "Zarchiwizowane" filter |

**Coupons of Akademia Anny:**

| Code       | Tab         | Rule                                               |
| ---------- | ----------- | -------------------------------------------------- |
| `JESIEN20` | Aktywne     | 20%, only Nawyki w 30 dni, 10 uses, 1 per person   |
| `KWOTA50`  | Aktywne     | 50 zł off courses, cart worth at least 200 zł      |
| `VIP100`   | Aktywne     | 100%, everything, only for ewa@example.com, 5 uses |
| `EBOOK10`  | Aktywne     | 10 zł off products                                 |
| `ZIMA15`   | Zaplanowane | 15%, everything, starts 30 days after seeding      |
| `STARY10`  | Wygasłe     | 10%, ended at seeding                              |

**Other data:**

- Pages: "Strona główna" `/`, published from the "O mnie" template; "Nawyki w 30 dni: oferta" `/nawyki`, a draft from the sales template.
- Invoice data: sole trader "Anna Kowalska Coaching", NIP 1234563218, VAT exempt, Warszawa.
- Studio Bartka: onboarding finished, a violet brand colour, "Kurs Bartka" (150 zł, one text lesson), Karolina enrolled.
- Ola's e-book queues a "product access" email: with the worker running, it is in Mailpit.

## Smoke run

About an hour, in this order. A failure here stops the run: report it before the full run.

| #   | Case                     | With                                        |
| --- | ------------------------ | ------------------------------------------- |
| 1   | TC-REG-01                | the seeded data in the panel                |
| 2   | TC-1.2b-04 (first steps) | Anna signs in                               |
| 3   | TC-1.5c-04               | the panel's menu and search                 |
| 4   | TC-2.1-03                | the program of Nawyki w 30 dni              |
| 5   | TC-2.3c-05               | publishing Szkic kursu                      |
| 6   | TC-2.3a-04               | Tomasz signs in on the student area         |
| 7   | TC-REG-02                | Tomasz's course                             |
| 8   | TC-3-PAY-05              | Jan buys Poranna rutyna by card             |
| 9   | TC-REG-03                | a coupon, an offer and a refund             |
| 10  | TC-REG-07                | Checklista poranna claimed by a new address |
| 11  | TC-REG-08                | two platforms stay apart                    |
| 12  | TC-4-PAGES-09            | the published home page                     |
| 13  | TC-REG-10                | the data export                             |

## Full run

Run each file's cases in order, with the data in the second column. "EN" cases follow each file's own rule.

| File                                                | Data to use                                                                                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0-setup.md`, `1.1-db-tenancy.md`, `1.3-modules.md` | the repository; not the QA database                                                                                                                                           |
| `1.2a-auth-backend.md`, `1.2b-auth-screens.md`      | anna@example.com for sign-in; the sign-up cases need an empty database (ADR 0047)                                                                                             |
| `1.4-i18n.md`, `1.5a`–`1.5c`, `1.9`, `1.10`         | anna@example.com; `ENABLE_UI_SHOWCASE=1` where the file asks                                                                                                                  |
| `2.1-courses.md`                                    | Nawyki w 30 dni (program, lesson editor), Szkic kursu (publishing); TC-2.1-01's empty state needs a database without the QA seed                                              |
| `2.2-video-files.md`                                | "Jak działa nawyk" for a video, "Medytacja na start" and "Materiały do pobrania" for audio and files                                                                          |
| `2.3a-student-access.md`                            | Tomasz (password), Jan (link sign-in), Grupa mentoringowa (private, access end)                                                                                               |
| `2.3b-learning.md`                                  | Tomasz in Nawyki w 30 dni: "Plan tygodnia" and "Podsumowanie" are the drip cases; the seeded comment for TC-2.3b-07                                                           |
| `2.3c-lesson-content.md`                            | Szkic kursu (empty text lesson); the second platform is Studio Bartka with Karolina                                                                                           |
| `3-payments.md`                                     | Poranna rutyna (installments), Nawyki w 30 dni (card, refund)                                                                                                                 |
| `3-products.md`                                     | the five products; Ola for "Twoje produkty"                                                                                                                                   |
| `3-creator-screens.md`                              | Warsztat: planowanie tygodnia (promo, cover), Poradnik 2025 (archive), Ola as a buyer of the e-book                                                                           |
| `3-coupons.md`                                      | the seeded coupons stand in for the ones TC-3-COU-01 creates: still create one new coupon there, and try `jesien20` as a duplicate                                            |
| `3-invoicing.md`                                    | the seeded invoice data; a sandbox account                                                                                                                                    |
| `3-transactional-emails.md`                         | Jan buys Nawyki w 30 dni with `JESIEN20` and Poranna rutyna in installments; Studio Bartka for TC-3-EM-05                                                                     |
| `3-orders.md`                                       | the paid seeded orders (Nawyki w 30 dni by card); an invoicing service for TC-3-ORD-02 and 04                                                                                 |
| `3-students.md`                                     | Tomasz, Ewa, Jan and Ola; Karolina of Studio Bartka must never show; Poranna rutyna (capacity 50) for the import's refusals, with its capacity lowered                        |
| `3-installments.md`                                 | a student of your own with a course in 3 installments; a Stripe test clock for the later installments                                                                         |
| `3-student-screens.md`                              | the whole catalogue of Akademia Anny; Jan's and Ola's purchases; Karolina of Studio Bartka enrolled on Akademia Anny too for TC-3-STU-06 step 5                               |
| `3-legal-consents.md`                               | Akademia Anny with a published page at `/regulamin`; Nawyki w 30 dni; a free product; Tomasz in the student area                                                              |
| `3-beta-readiness.md`                               | Stripe test keys; TC-3-BETA-01 is one command, on its own database                                                                                                            |
| `4-pages.md`                                        | the two seeded pages                                                                                                                                                          |
| `5-quizzes.md`                                      | a course of your own with a quiz, and Tomasz as its student                                                                                                                   |
| `5-assignments.md`                                  | a course of your own with an assignment, and Tomasz as its student                                                                                                            |
| `5-certificates.md`                                 | a course of your own that Tomasz completes, and a student added by email who never typed a name                                                                               |
| `5-bookings.md`                                     | a free and a paid meeting type of your own with hours on every day; Stripe test keys for TC-5-BOOK-03; own Google and Zoom apps for TC-5-BOOK-08 and 09; Tomasz as the client |
| `TC-REG-04` … `TC-REG-09` below                     |                                                                                                                                                                               |

## TC-REG-01 — The seeded data in the panel

**Mockup:** `CoursesList`, `Coupons`, `PagesList`

**Steps:**

1. Sign in as anna@example.com. Open Treści › Produkty, then Sprzedaż › Kupony and its three tabs, then the pages list.
2. Open Nawyki w 30 dni › Kursanci, then Poranna rutyna's settings.
3. In another private window, sign in as bartek@example.com and open Produkty.

**Expected result:**

- (1) Every course, product, coupon and page of "Seeded data" is there, with its state, price and tab as listed; nothing else.
- (2) Tomasz with 2 of 6 lessons done; Poranna rutyna has 365 days of access and capacity 50.
- (3) Only "Kurs Bartka".

## TC-REG-02 — A student's course on seeded progress

**Mockup:** `StudentCourse`, `StudentLesson`

**Preconditions:** `http://akademia-anny.localhost:3000/learn`, signed in as tomasz@example.com.

**Steps:**

1. Open the home, then Nawyki w 30 dni.
2. Open "Medytacja na start" and play it; open "Materiały do pobrania" and download the PDF.
3. Open "Plan tygodnia" and "Podsumowanie".
4. Open "Witaj w kursie" and read the comments; add one. Complete "Medytacja na start".
5. Open Grupa mentoringowa.

**Expected result:**

- (1) Two courses; Nawyki w 30 dni at 2 of 6 lessons, with "Kontynuuj".
- (2) The player plays 10 s of silence with working controls; the PDF opens and reads "Plan nawyków".
- (3) Both locked: "Plan tygodnia" opens 7 days after seeding, "Podsumowanie" 30 days after seeding, each date in the platform's time zone.
- (4) Tomasz's seeded comment is there and the new one is added; progress goes to 3 of 6.
- (5) The course shows its access end, 30 days after seeding.

## TC-REG-03 — Coupon, offer, purchase and refund across modules

**Mockup:** `Checkout`, `ThankYou`

**Preconditions:** Stripe linked (Setup step 4); a private window, signed out.

**Steps:**

1. Add Nawyki w 30 dni to the cart; apply `KWOTA50`.
2. Add the e-book offer (29 zł); apply `KWOTA50` again.
3. Replace it with `JESIEN20`; pay as `qa+reg3@example.com` with `4242 4242 4242 4242`.
4. Sign in to the student area with the emailed link (Mailpit); open the course and "Twoje produkty".
5. As Anna: open the order, then Kupony › `JESIEN20`.
6. Refund the order fully in Stripe's dashboard; reload the student area and the coupon.

**Expected result:**

- (1) Refused with the minimum cart message: the cart is worth 199 zł.
- (2) Accepted: cart 228 zł, discount 50 zł on the course, total 178 zł.
- (3) "Rabat JESIEN20" of 39,80 zł on the course only; total 188,20 zł. In Stripe the charge equals the total shown.
- (4) Access to the course and the e-book; the access emails in Mailpit.
- (5) The order shows the discount and the code; `JESIEN20` has 1 use.
- (6) The course and the e-book are gone from the student area; `JESIEN20` is back to 0 uses.

## TC-REG-04 — A bundle and a products-only coupon

**Mockup:** `Checkout`, `StudentHome`

**Steps:**

1. Signed out, add "Pakiet: kurs + e-book" to the cart; apply `JESIEN20`, then `EBOOK10`.
2. Pay as `qa+reg4@example.com` by card.
3. Open the student area.

**Expected result:**

- (1) `JESIEN20` is refused (it names only the course, not the bundle); `EBOOK10` takes 10 zł off: 219 zł.
- (2) Paid.
- (3) Nawyki w 30 dni in the courses, the e-book in "Twoje produkty".

## TC-REG-05 — An email-list coupon and a free order

**Mockup:** `Checkout`, `ThankYou`

**Steps:**

1. Add Habits in English to the cart; apply `VIP100`; continue with `jan@example.com`.
2. Go back; continue with `ewa@example.com`.
3. Start again with Poranna rutyna; try `ZIMA15`, then `STARY10`.

**Expected result:**

- (1) The neutral refusal "Ten kod nie może być użyty przy tym zamówieniu."
- (2) Total 0 EUR: no card form, straight to ThankYou; Ewa has Habits in English in her student area; no invoice.
- (3) Both refused as not active.

## TC-REG-06 — Items that cannot be sold

**Mockup:** `Checkout`

**Steps:**

1. Add by address (see Setup): `product:kalendarz-2026`, `product:audiobook-szkic`, `course:szkic-kursu`, `course:grupa-mentoringowa`.
2. Add Nawyki w 30 dni and Habits in English to one cart; continue to payment.

**Expected result:**

- (1) None of them is added; each shows the not-for-sale message (for a course "Ten kurs nie jest teraz w sprzedaży."). The message does not tell a draft from a private or ended item.
- (2) The payment does not start and no Stripe session is created. There is no dedicated message for two currencies yet: record the message shown, and report it if it does not say what to do.

## TC-REG-07 — Free claim and the product email

**Mockup:** `EmailProductAccess`

**Steps:**

1. Claim Checklista poranna as `qa+reg7@example.com`; open Mailpit.
2. Follow the confirmation link; open the student area from the next email.
3. Claim it again with the same address and confirm again.

**Expected result:**

- (1) A confirmation email in Polish, in the platform's brand.
- (2) The checklist in "Twoje produkty"; its PDF downloads.
- (3) Another confirmation email; after confirming, the checklist is still listed once.

## TC-REG-08 — Two platforms stay apart

**Mockup:** `Login`, `StudentHome`

**Steps:**

1. On `http://studio-bartka.localhost:3000/learn`, sign in as tomasz@example.com; then as karolina@example.com.
2. On `http://akademia-anny.localhost:3000/learn`, sign in as karolina@example.com.
3. As Anna, copy the panel address of a Nawyki w 30 dni lesson; as Bartek, open it in his panel.
4. As Karolina on Studio Bartka, open `/learn/courses/nawyki-w-30-dni`.

**Expected result:**

- (1) Tomasz is refused, with nothing that tells he has an account on another platform; Karolina sees only Kurs Bartka.
- (2) Refused the same way.
- (3) Not found; nothing of Akademia Anny shows.
- (4) Not found.

## TC-REG-09 — Public pages

**Mockup:** `PagesList`, `PageBuilder`

**Steps:**

1. Signed out, open `http://akademia-anny.localhost:3000/` and `/nawyki`.
2. As Anna, publish "Nawyki w 30 dni: oferta"; reload `/nawyki` signed out.

**Expected result:**

- (1) The home page renders in the brand colour; `/nawyki` is not found while it is a draft.
- (2) The sales page renders, with its title in the browser tab.

## TC-REG-10 — The data export holds everything seeded

**Steps:**

1. As Anna, Moje konto › data export (TC-1.7-10); open the archive.
2. As Bartek, the same.

**Expected result:**

- (1) Courses (5, with their lessons), products (7, with files, covers and bundle items), coupons (6, with the uses from TC-REG-03 to 05) and offers, enrolments with progress, comments, pages, orders and the invoice data. Nothing of Studio Bartka.
- (2) Only Kurs Bartka, its lesson and Karolina's enrolment.

## TC-REG-11 — A promo, a coupon and the buyers screen

**Steps:**

1. As Anna, Produkty: open the "Zarchiwizowane" filter, then restore Poradnik 2025 from its row menu and archive it again.
2. Signed out, buy Warsztat: planowanie tygodnia with `EBOOK10` (Stripe test card).
3. As Anna, open the product's Kupujący screen; search for the buyer, export the CSV.

**Expected result:**

- (1) Poradnik 2025 shows only under the filter; restoring puts it back in "Wszystkie", archiving hides it again. A buyer keeps access throughout.
- (2) The checkout shows 59 zł crossed against 99 zł, then 49 zł with the coupon.
- (3) The buyer is listed with the paid order; the CSV holds the same row. "Odbierz dostęp" is not offered for a paid order.

## Results sheet

Copy it with the run's date. Status: Pass, Fail, Blocked, N/A. For a failure, note the steps, browser, language and a screenshot or an issue link.

| Case      | Status | Browser / language | Notes or issue |
| --------- | ------ | ------------------ | -------------- |
| TC-REG-01 |        |                    |                |
| …         |        |                    |                |
