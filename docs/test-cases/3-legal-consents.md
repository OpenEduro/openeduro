# Test cases — 3 Legal links and consents

Manual checks for the PLAN items 3 "Creator's legal links" and "Marketing consent" (ADR 0042).

**Preconditions:**

- `pnpm db:migrate`, `pnpm db:seed:qa`, the worker restarted, Mailpit running, Stripe in test mode as in `3-payments.md`.
- Student area: `http://akademia-anny.localhost:3000`.
- A published page at `/regulamin`, a free product with the emailed confirmation and one without it.

## TC-3-LEG-01 — Setting the links

**Mockup:** none (new screen)

**Steps:**

1. As the owner, open Ustawienia › Regulamin i zgody on a platform without links; look at the setup list on the dashboard too.
2. Save `http://…`, then a page that does not exist, then `/regulamin` for the terms and an `https://` address for the privacy policy.
3. Take the page `/regulamin` down and open the screen again.
4. Repeat at 390 px, with the keyboard only, in the dark theme and in English. Open the address as a team member who is not an administrator.

**Expected result:**

- (1) The screen says that buyers accept nothing; the setup list has "Dodaj regulamin".
- (2) The first two are refused under the field. The third is saved, the note is gone and the task is done. Typing suggests the published pages.
- (3) The screen says that the page is no longer published.
- (4) No sideways scrolling, a visible focus. The member gets the 404 page and has no such section.

## TC-3-LEG-02 — Buying

**Mockup:** `Checkout`

**Steps:**

1. With both links set, open the checkout; press "Dalej" without ticking anything.
2. Open both documents from the checkbox and come back.
3. Accept, leave the marketing box as it is, and pay. Repeat with the marketing box ticked and another email.
4. Leave only one link in the settings, and look at the checkout. Then none.
5. Open the checkout, change a link in the panel, then press "Dalej".

**Expected result:**

- (1) The terms and the waiver are marked as missing, the marketing box is not. It is never ticked beforehand.
- (2) They open in a new tab; what was typed stays.
- (3) The order confirmation repeats the waiver and both addresses. Only the second person is under "Zgoda marketingowa" in Kursanci.
- (4) The sentence names the one document; without links there is no terms box and the purchase works.
- (5) The checkout says that the documents changed, shows the new ones and asks again. No order is started.

## TC-3-LEG-03 — Free products

**Mockup:** none

**Steps:** claim the product with the emailed confirmation and the marketing box ticked; look at Kursanci before and after confirming the link. Claim the other product with another email.

**Expected result:** the terms are required here too, without the waiver. The first person has the consent only after confirming; the second at once.

## TC-3-LEG-04 — The student's account

**Mockup:** `StudentAccount`

**Steps:**

1. As a student added by hand, open Ustawienia konta; tick "Chcę dostawać…", reload, untick.
2. Tick it again and download the data copy.
3. Delete the account of a student with a paid order and a consent; export the platform's data (Dane i RODO).

**Expected result:**

- (1) The box starts unticked. Each change is confirmed at once and stays after a reload.
- (2) The copy lists each consent with its text and the times it was given and withdrawn.
- (3) The platform's export keeps the terms and the waiver of the order, not the marketing consent.

## TC-3-LEG-05 — The panel and the footers

**Mockup:** `Students`, `StudentDetail`

**Steps:**

1. In Kursanci open the tab "Zgoda marketingowa", search in it, export the CSV, open a student.
2. Look at the bottom of the catalogue, the checkout, the thank-you page, the student login, a course and a lesson, on a desktop and at 390 px.
3. Schedule the platform's deletion and open the student login.

**Expected result:**

- (1) Only students who agreed; the CSV and the student's page show since when.
- (2) Links to the documents that are set. They cover nothing on a phone.
- (3) The closed platform shows no links.
