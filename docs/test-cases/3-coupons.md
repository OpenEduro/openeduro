# Test cases — 3 Coupons and cart offers

Manual checks for PLAN item 3 "Coupons" and the "Dodaj do koszyka teraz" offers (ADR 0034): the Coupons screen, offers on courses and products, the coupon field and offers at checkout, limits, a cart discounted to 0 and refunds.

**Preconditions:** as in `3-payments.md` (Stripe in test mode, the platform's Stripe account linked, Mailpit), `pnpm db:migrate` run after this change. Signed in as `anna@example.com` / `Demo12345!`; at least two priced courses and one priced product. Cases marked "EN" are repeated with the panel language set to English.

## TC-3-COU-01 — The Coupons screen

**Mockup:** `Coupons`

**Steps:**

1. Open Sprzedaż › Kupony with no coupons; then press "+ Nowy kupon" and save it empty.
2. Create `JESIEN20`: 20%, for one chosen course, everyone, 10 uses, 1 per person; create `KWOTA50`: 50 zł, all courses, minimum cart 200 zł; create `VIP`: 100%, for two emails.
3. Try `jesien20` again; try a 100% coupon without any limit.
4. Search for "JES"; switch the tabs; press "Zakończ teraz" on `KWOTA50` and confirm.
5. Use only the keyboard; repeat in EN.

**Expected result:**

- (1) The empty state; errors under each required field, focus on the first.
- (2) Each saves with a snackbar and appears in "Aktywne".
- (3) "Kod jest już zajęty" under the code; for the 100% coupon a warning, but it can be saved.
- (4) The search finds `JESIEN20`; `KWOTA50` moves to "Wygasłe".
- (5) Dialogs return focus to their button; all texts are in English.

## TC-3-COU-02 — Offers on a course

**Mockup:** `Checkout` (offers under the summary)

**Steps:**

1. In a course's settings, "Oferty w koszyku": add an offer of the product at a price equal to its own; then a lower price; add a third offer.
2. Save; reload.

**Expected result:**

- (1) An error under the price (the offer must be cheaper than the item); no more than 2 offers can be added.
- (2) The offers are kept.

## TC-3-COU-03 — Coupon and offer at checkout

**Mockup:** `Checkout`

**Steps:**

1. Add the course to the cart; enter `NIEMA`, press "Zastosuj".
2. Enter `JESIEN20`.
3. Press "Dodaj" on the offer; then remove it.
4. Pay with a Stripe test card; open the student area; open the invoice if a service is connected.

**Expected result:**

- (1) A message that the code does not exist, under the field, which keeps the focus.
- (2) "Kod JESIEN20 dodany", a "Rabat JESIEN20" line, the total lowered.
- (3) The offer appears in the summary with its price and disappears again; prices never change without the server.
- (4) Access to the course (and the offer's item); in Stripe the charge equals the total shown; the invoice shows the discounted amounts.

## TC-3-COU-04 — Limits and lists

**Steps:**

1. Buy with `JESIEN20` again as the same buyer.
2. Use `VIP` with an email that is not on its list; then with one that is.
3. Use `KWOTA50` (ended); use a coupon whose minimum cart is not reached.

**Expected result:**

- (1) and (2, not on the list) The same neutral message: "Ten kod nie może być użyty przy tym zamówieniu."
- (2, on the list) The order is 0 zł: no card form, straight to ThankYou, access granted, no invoice.
- (3) A message that the code is not active; a message about the minimum cart value.

## TC-3-COU-05 — Refund returns the use

**Steps:**

1. Refund the `JESIEN20` order fully in Stripe's dashboard (test mode).
2. Look at the coupon's uses; open the student area.

**Expected result:**

- The use goes back ("0 / 10"); the course is no longer available to the buyer. A partial refund keeps the use.

## TC-3-COU-06 — Data export and EN

**Steps:**

1. Download the platform's data export.
2. Repeat TC-3-COU-03 in English.

**Expected result:**

- (1) A `coupons` part with the coupons, their uses and the offers.
- (2) All checkout texts about coupons and offers are in English.

## TC-3-COU-07 — The first coupon, and a second one right after

**Preconditions:** a platform without coupons. In the browser's developer tools, slow the network down ("Slow 4G").

**Steps:**

1. Open Sprzedaż › Kupony, press "+ Nowy kupon", create `PIERWSZY` (10%).
2. As soon as the dialog closes, press "+ Nowy kupon" again and type a code, before `PIERWSZY` appears in the list.
3. Wait for the list, then press Escape.

**Expected result:**

- (2) The dialog opens.
- (3) `PIERWSZY` appears in the list behind the dialog; the dialog stays open and keeps the code. After Escape the focus is on "+ Nowy kupon" above the list.
