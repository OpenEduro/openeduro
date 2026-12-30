# Test cases — 3 Installments ("Raty")

Manual checks for the `Subscriptions` screen of PLAN item 3 "Creator screens" (ADR 0039): the list of installment plans, unpaid installments, and cancelling a plan.

**Preconditions:**

- `pnpm db:migrate`, the worker restarted, Mailpit running.
- Stripe in test mode, as in `3-payments.md`, with `invoice.payment_failed` among the webhook's events.
- A course sold in 3 installments, bought by a student with the card `4242 4242 4242 4242` (TC-3-PAY-07). Later installments come by a test clock, or by "Update subscription" in Stripe's dashboard.
- Signed in as `anna@example.com` / `Demo12345!`.

## TC-3-INS-01 — The list

**Mockup:** `Subscriptions` (without trials, recurring products and "Utwórz subskrypcję", ADR 0039)

**Steps:**

1. On a platform with no installment orders, open Sprzedaż › Raty.
2. On Akademia Anny, open the list; switch the tabs; search by name, email, course title and `#<order number>`; search for "zzz".
3. Follow the student's name and the order's number.
4. Narrow the window to 390 px; use only the keyboard; switch to the dark theme and to English.

**Expected result:**

- (1) "Jeszcze nie ma płatności ratalnych" with "Przejdź do produktów".
- (2) The header shows the monthly sum and the number of running plans. The plan shows 165,66 zł / mies., 1/3, the date a month after the purchase, and "Aktywne". "zzz" shows "Brak wyników dla „zzz”".
- (3) The student's page and the order open.
- (4) No sideways scrolling, a visible focus, every text translated.

## TC-3-INS-02 — An unpaid installment

**Steps:**

1. In Stripe, change the customer's card to `4000 0000 0000 0341` and let the next installment be charged.
2. Read the student's email in Mailpit; look at Raty, "Zaległe", and at Kursanci, "Zaległości".
3. Press "Opłać ratę" and pay with another card.
4. Let the third installment be charged.
5. Repeat 1 with another student, and in the database set the order's `overdue_since` to 15 days ago; queue the access job by letting Stripe retry, or wait for it. Then pay.

**Expected result:**

- (2) "Nie udało się pobrać raty" with the amount, the day 14 days from now and the button; the course still opens. Both tabs show the student, with "Zaległa płatność".
- (3) Stripe's page takes the payment; the plan is "Aktywne" with 2/3, and the student leaves "Zaległości".
- (4) The new card is charged.
- (5) "Dostęp wstrzymany" in the list. After paying, the course opens again with the progress kept.

## TC-3-INS-03 — Cancelling

**Mockup:** `Subscriptions` (dialog)

**Steps:**

1. Press "Anuluj" on a running plan and submit without the confirmation.
2. Confirm with "Odbierz dostęp" ticked; look at Stripe, the student's courses and email.
3. Cancel another plan with "Odbierz dostęp" unticked.
4. Refund the second order whole.

**Expected result:**

- (1) "Potwierdź anulowanie." under the checkbox, which has the focus; "Odbierz dostęp" is ticked at the start.
- (2) The subscription is cancelled in Stripe with no refund, an open invoice is void, the course is closed, and the email says so.
- (3) The course stays open; the email says that access stays.
- (4) The course closes.

## TC-3-INS-04 — Who may see it

**Steps:**

1. Sign in as a member who is neither owner nor admin and open `/admin/subscriptions`.

**Expected result:**

- "Nie znaleźliśmy tej strony".
