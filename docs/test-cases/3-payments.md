# Test cases — 3 Payments module

Manual checks for PLAN item 3 "Payments module" (ADR 0030) with Stripe itself in test mode: linking a Stripe account (Connect) or a platform's own keys, the onboarding step "Płatności" and the setup task "Połącz Stripe", a course's price, the checkout with card, BLIK, Przelewy24 and installments, the ThankYou page, refunds and cancelled plans closing the course.

**Preconditions:** `pnpm db:migrate`, then `pnpm dev` with `PLATFORM_DOMAIN=localhost:3000` (the platform's address is then `http://<address>.localhost:3000`). A Stripe account in test mode with Connect enabled: `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` (its test keys) and `STRIPE_WEBHOOK_SECRET` from `stripe listen --forward-connect-to localhost:3000/api/webhooks/stripe` (Stripe CLI). Signed in as `anna@example.com` / `Demo12345!` (the platform owner). Cases marked "EN" are repeated with the panel language set to English ("Moje konto" → "Język panelu").

## TC-3-PAY-01 — Linking Stripe and its states

**Mockup:** `SettingsPayments` ("Stripe")

**Steps:**

1. Open "Ustawienia" → "Płatności" on a platform without an account.
2. Press "Połącz Stripe"; in Stripe's onboarding, leave before the end ("Return to …").
3. Press "Dokończ weryfikację w Stripe"; finish the onboarding with Stripe's test data.
4. In Stripe's dashboard (test mode), turn off BLIK for the account; open "Płatności" again.
5. Repeat 1–4 in EN, and with the keyboard only.

**Expected result:**

- (1) "Nie połączono", the text that the money goes straight to the creator's Stripe account with no commission, "Połącz Stripe" and its hint. No invoice data (it comes with invoicing).
- (2) Back on "Płatności": "Wymaga działania w Stripe" (or "Weryfikacja w Stripe" while Stripe checks), the account id in monospace.
- (3) "Połączono · wypłaty aktywne", "Otwórz panel Stripe" (opens Stripe's dashboard in a new tab), the methods with ✓: cards and wallets, BLIK with "Nie obsługuje płatności cyklicznych (rat).", Przelewy24 (if Stripe activated it for the account).
- (4) BLIK shows "–" and reads "(nieaktywna)" to a screen reader.
- (5) Every text is in English; every action is reachable with Tab and visible focus.

## TC-3-PAY-02 — The onboarding step and the setup task

**Mockup:** `Onboarding6` ("Płatności"), `Main` ("Dokończ konfigurację")

**Steps:**

1. On an empty installation, go through the onboarding up to "Dane do faktur"; skip it.
2. On "Płatności", press "Pomiń na razie"; on "Gotowe", go to the dashboard.
3. Press "Połącz Stripe" in "Dokończ konfigurację".
4. Open `/admin/onboarding?step=payments`, press "Połącz Stripe" and finish Stripe's onboarding.

**Expected result:**

- (1)–(2) "Krok 6 z 6", the state "Nie połączono", the 0% text, "Połącz Stripe" and "Do czasu połączenia możesz budować kursy…"; "Gotowe" lists "Połącz Stripe" as to do.
- (3) It opens "Ustawienia" → "Płatności".
- (4) Stripe returns to the step on its own, now "Połączono · wypłaty aktywne" with the methods; "Dalej" goes to the dashboard, where the task is done.

## TC-3-PAY-03 — A platform's own Stripe keys (no Connect platform)

**Mockup:** `SettingsPayments`

**Preconditions:** `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET` removed from `.env`, `pnpm dev` restarted, a platform without an account.

**Steps:**

1. Open "Płatności"; press "Zapisz klucze" with empty fields.
2. Type `pk_test_x` as the secret key, a live publishable key with a test secret key, and `secret` as the webhook secret; save.
3. Copy the webhook address; in Stripe's dashboard (test mode) add a webhook with it for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `charge.refunded`, `refund.updated`, `refund.failed`, `customer.subscription.deleted` and `account.updated`.
4. Paste the account's test keys and the webhook's signing secret; save. Reload.
5. Sell a course as in TC-3-PAY-05.

**Expected result:**

- (1) "To pole jest wymagane." under each field, the focus on the first.
- (2) Each field says what its key starts with; mixed modes: "Oba klucze muszą być testowe albo oba produkcyjne."
- (3) The address is `<app address>/api/webhooks/stripe/<platform id>`; "Skopiowano adres".
- (4) "Zapisano klucze"; after the reload "Połączono · tryb testowy" and that no money arrives and invoices are still issued (with live keys "Połączono · wypłaty aktywne"; ADR 0051), no "Połącz Stripe", the keys are not shown ("Klucze są zapisane i nie są pokazywane…").
- (5) The payment goes to the creator's own account; the webhook deliveries in Stripe answer 200.

## TC-3-PAY-04 — A course's price

**Mockup:** `CourseSettings` ("Cena")

**Steps:**

1. Open a published course's "Ustawienia". Type `1,99` as the price and `13` as installments; save.
2. Type `497`, installments `3`, compare-at price `400`; save. Then compare-at `697`; save; reload.
3. Change the currency to EUR and the price to `0,49`; save. Then clear the price; save.
4. Repeat in EN, with the keyboard only, and with a screen reader on the price fields.

**Expected result:**

- (1) "Najniższa cena to 2." (price), "Największa wartość to 12." (installments); the focus moves to the price.
- (2) "Cena przekreślona musi być wyższa od ceny."; then "✓ Zapisano zmiany", and after the reload 497, 697 and 3.
- (3) "Najniższa cena to 0,5."; an empty price saves: the course is no longer sold (its checkout is not found).
- (4) Labels and hints are read with each field; "Ceny są brutto…" links to "Płatności".

## TC-3-PAY-05 — Buying a course by card

**Mockups:** `Checkout`, `ThankYou`, `EmailWelcome`

**Steps:**

1. Sign out (or use another browser). Open `http://akademia-anny.localhost:3000/checkout/<course address>` for the course of TC-3-PAY-04.
2. Press "Dalej" with empty fields.
3. Fill in a new email and a name, tick the waiver, press "Dalej".
4. Pay with `4000 0000 0000 0002` (declined).
5. Pay with `4000 0027 6000 3184` (3-D Secure), complete the challenge.
6. Open the welcome email in Mailpit (http://localhost:8025) and its link.
7. Repeat 1–5 in EN (browser language) and with the keyboard only.

**Expected result:**

- (1) The platform's mark and name, "Bezpieczna płatność", the summary with the course, "Kurs online · dostęp bez limitu czasu", 697,00 zł struck through, "Do zapłaty 497,00 zł", the installments line and the seller. The page matches the mockup without the company, coupon and cart offers (their PLAN items).
- (2) "To pole jest wymagane." under the email and the name, "Zaznacz, aby dostać dostęp od razu." under the waiver; the focus on the email.
- (3) "Płatność" with the buyer's name and email, "Zmień dane", Stripe's form with the account's methods, "Zapłać 497,00 zł". No "Ten kurs nie przyjmuje teraz płatności": if it shows, the server log names the parameter Stripe refused.
- (4) Stripe's message stays on the page; nothing is charged.
- (5) The ThankYou page: "Dziękujemy, <first name>!", "Zamówienie #N opłacone. Dostęp do kursu wyślemy na <email>.", the course, "Przejdź do kursu". In Stripe's dashboard the payment is on the creator's account with no application fee.
- (6) "Masz dostęp: <course>"; the link signs in on the platform's address and the course is on "Moje kursy".
- (7) Every text is in English (Stripe's form in English too); every control is reachable with Tab, and the waiver's checkbox is read with its text and hint.

## TC-3-PAY-06 — BLIK and Przelewy24

**Mockup:** `Checkout`

**Steps:**

1. Buy a course in PLN with BLIK, using Stripe's test code.
2. Buy one with Przelewy24, choosing a test bank and authorizing.
3. Buy one with Przelewy24 and fail the authorization.

**Expected result:**

- (1) Paid at once; the ThankYou page says it is paid.
- (2) Stripe's redirect returns to the ThankYou page; while Stripe has not confirmed, "Zamówienie #N czeka na potwierdzenie płatności…" and "Sprawdź ponownie"; then paid, and the welcome email arrives.
- (3) The order stays unpaid and the course does not open.
- BLIK is not offered for installments or in EUR.

## TC-3-PAY-07 — Installments

**Mockup:** `Checkout` (installments)

**Steps:**

1. On a course at 497 zł in 3 installments, choose "3 raty kartą" and pay by card.
2. In Stripe's dashboard, open the customer's subscription; advance a test clock (or wait) through the next invoices.
3. Buy again in installments; in Stripe's dashboard, cancel the subscription before the last installment.

**Expected result:**

- (1) "Zapłać 165,68 zł"; the ThankYou page says paid; the course opens.
- (2) The subscription ends after the third invoice (165,66 zł each after the first); no fourth charge.
- (3) The order is cancelled and the course closes for the buyer (gone from "Moje kursy").

## TC-3-PAY-08 — Refunds close the course

**Steps:**

1. In Stripe's dashboard, refund part of a paid order's payment.
2. Refund the rest.
3. For a student the creator added by hand who also bought the course, refund the purchase whole.

**Expected result:**

- (1) The course stays open.
- (2) The course closes for the buyer.
- (3) The course stays open (access given by hand stays).

## TC-3-PAY-09 — A platform's deletion stops installment plans

**Steps:**

1. With an order in installments not yet paid off, schedule the platform's deletion ("Dane i RODO").

**Expected result:**

- The subscription is cancelled in Stripe's dashboard; nothing more is charged.
