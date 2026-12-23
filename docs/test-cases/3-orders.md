# Test cases — 3 Orders and order detail

Manual checks for the Orders and OrderDetail screens of PLAN item 3 "Creator screens" (ADR 0037): the orders list, the order detail with its documents and history, partial and full refunds, the refund email, the payment method, and abandoned or failed checkouts.

**Preconditions:**

- As in `3-payments.md`: Stripe in test mode, the platform's Stripe account linked, Mailpit.
- `pnpm db:seed:qa` run, then `pnpm db:migrate` after this change.
- Signed in as `anna@example.com` / `Demo12345!`.
- For the documents cases, an invoicing service connected (a sandbox account or the e2e stubs).

## TC-3-ORD-01 — The orders list

**Mockup:** `Orders`

**Steps:**

1. On a platform with no orders, open Sprzedaż › Zamówienia.
2. Buy Nawyki w 30 dni with BLIK, Poranna rutyna in installments by card, and an e-book with Przelewy24; leave one checkout unpaid.
3. Open the list again; switch through the tabs.
4. Search for an order number, part of a buyer's email, and part of a course title; then for "zzz".
5. Press "Eksport CSV" on the Opłacone tab.
6. Narrow the window to a phone's width; use only the keyboard.

**Expected result:**

- (1) "Jeszcze nie ma zamówień" with "Przejdź do kursów".
- (3) The orders, newest first, with number, buyer, item, amount, method ("BLIK", "Karta", "Przelewy24") and status. The header shows the last 30 days' revenue and "prowizja OpenEduro: 0,00 zł". The unpaid checkout is under Oczekujące only.
- (4) Each search finds its order; "zzz" shows "Brak wyników dla „zzz”" with "Wyczyść wyszukiwanie".
- (5) A CSV of exactly the paid orders shown.
- (6) Cards instead of a table, with no sideways scrolling. Every row opens with Enter, and the focus is visible.

## TC-3-ORD-02 — The order detail

**Mockup:** `OrderDetail`

**Steps:**

1. Open the BLIK order from TC-3-ORD-01.
2. Open the installment order after its second installment (Stripe test clock).
3. Open an order paid before this change.

**Expected result:**

- (1) Breadcrumbs "Zamówienia" with a back arrow and "Zamówienie #N". The page shows:
  - the buyer, date, items, amount, method "BLIK", Stripe's payment id and status "Opłacone";
  - the invoice with "Pobierz fakturę", which opens the document at the service;
  - a history with the payment, the course access opened and the invoice issued and emailed.
- (2) "Raty: 2 z 3" in the details, and both installments in the history.
- (3) Method "—"; everything else shown.

## TC-3-ORD-03 — Refund dialog: validation

**Mockup:** `OrderDetail` (dialog "Zwrócić środki?")

**Steps:**

1. On a paid order, press "Zwróć środki".
2. Clear the amount, then type 0 and an amount above the order's total; press "Zwróć środki".
3. Choose "Inny" without a description; then type 4 characters.
4. Leave the confirmation unticked.
5. Close with Escape.

**Expected result:**

- (1) The amount shows the whole order, with the hint "Maks. … zł. Zwrot częściowy jest możliwy." The reason is empty and the confirmation is unticked.
- (2) "Kwota zwrotu musi być większa od 0." and "Nie możesz zwrócić więcej niż zostało (… zł)."; letters show "Wpisz kwotę, np. 120,50." under the field, and the focus goes to it.
- (3) The description is required, with at least 5 characters; its counter shows n/300.
- (4) "Potwierdź, że rozumiesz skutki zwrotu."
- (5) The dialog closes, the focus returns to "Zwróć środki", and nothing was refunded.

## TC-3-ORD-04 — Partial refund

**Steps:**

1. On the BLIK order of 199 zł, refund 50 zł, reason "Prośba kupującego", "Odbierz dostęp" unticked.
2. Refund another 49 zł with "Odbierz dostęp" ticked.
3. Check Mailpit, Stripe's dashboard, and the invoicing service.

**Expected result:**

- (1) The snackbar "Zwrot zlecony…". After Stripe confirms, the status is "Zwrócone częściowo", and the history lists "zwrot 50,00 zł — Prośba kupującego, zlecony przez Anna Kowalska". The buyer keeps access.
- (2) The maximum in the dialog is now 149 zł. The dialog says nothing about access for the rest of the order ("Zwrot całości zamyka dostęp…" shows only for the whole). After the refund the details say "Dostęp odebrany przy zwrocie", the history "zamknięto dostęp: …", and the buyer's course closes.
- (3) Two refund emails in the platform's brand, each with its amount and when the money comes back; the second says that access closed. Stripe shows two partial refunds with the reason. The service issues a correction for each refund.

## TC-3-ORD-05 — Full refund and installments

**Steps:**

1. Refund the whole installment order while installments are still due.
2. Refund the rest of the order from TC-3-ORD-04.

**Expected result:**

- (1) Every paid installment is refunded, the plan stops (no further charge), the status is "Zwrócone", access closes, and one refund email arrives.
- (2) The status is "Zwrócone", and "Zwróć środki" is no longer offered.

## TC-3-ORD-06 — A refund made in Stripe's dashboard

**Steps:**

1. In Stripe's dashboard, refund 20 zł of a paid order.
2. Open the order in the panel.

**Expected result:**

- (1) A refund email arrives once.
- (2) The history lists "zwrot 20,00 zł w panelu Stripe" with no reason, and the status is "Zwrócone częściowo".

## TC-3-ORD-07 — Abandoned and failed checkouts

**Steps:**

1. Start a checkout and leave it; expire its session (Stripe CLI `stripe checkout sessions expire`, or wait 24 hours).
2. Pay with Przelewy24 and choose "Fail test payment" on Stripe's test page.

**Expected result:**

- (1) The order disappears from Oczekujące and from every tab. Opened by its address, its history ends with "płatność porzucona — sesja wygasła".
- (2) The order shows under Nieudane with the status "Nieudane" and "płatność nieudana" in its history; no access is granted and "Zwróć środki" is not offered.

## TC-3-ORD-08 — Who may see orders and refund

**Steps:**

1. As a member (not an owner or admin) of Akademia Anny, open Sprzedaż › Zamówienia and an order's address.
2. Call the refund action for an order of Studio Bartka with Anna's session (e.g. replay the request with another order id).

**Expected result:**

- (1) Both show "not found", like the coupons: orders hold the buyers' personal data, so only owners and admins see them; the refund action refuses too.
- (2) Refused as "not found"; nothing of Studio Bartka is shown or refunded.

## TC-3-ORD-09 — English

**Steps:**

1. Switch the panel to English; repeat TC-3-ORD-01 (3) and TC-3-ORD-03 (2).

**Expected result:**

- Every label, status, method, error and the snackbar are in English.
