# Test cases — 3 Before the private beta

What must be true before the first real buyers (PLAN Phase 3 "Done when", ADR 0045). The first case is one command; the rest needs a person, a bank app or a decision.

## TC-3-BETA-01 — The sale on Stripe itself (`pnpm test:stripe`)

**Preconditions:** a Stripe account in test mode (or a sandbox with its business details filled in: "Copy live account to sandbox" does it) that is **not** used for anything else, the Stripe CLI, `docker compose up -d --wait`.

**Steps:**

1. In the repository's root create `.env.stripe-test` (git-ignored) with the account's test keys (Developers → API keys):
   ```
   STRIPE_TEST_SECRET_KEY=sk_test_…
   STRIPE_TEST_PUBLISHABLE_KEY=pk_test_…
   ```
2. Run `pnpm test:stripe`. With other ports: `POSTGRES_PORT=5442 pnpm test:stripe`.
3. Put a key starting with `sk_live_` into the file and run it again; then restore the test key.

**Expected result:**

- (2) All tests pass: the keys are accepted in the panel; a purchase with a coupon and an offer opens both courses and a whole refund closes them; a purchase in 3 installments starts a plan; a refund on its way counts once it succeeds; a lost dispute closes the access and lowers the revenue, and a won one changes neither; a refund that fails shows the message and can be made again. The last one waits a few minutes for Stripe.
- (3) It stops at once with "live keys are refused" and does not print the key.

## TC-3-BETA-02 — Stripe Connect

**Preconditions:** `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET` of a Connect platform in test mode in `.env`.

**Steps:**

1. Do TC-3-PAY-01 (linking an account), then buy a course by card and refund it from the panel.
2. In Stripe's dashboard, open the payment on the connected account.

**Expected result:**

- (1) As in TC-3-BETA-01.
- (2) The payment is on the creator's account, with no application fee.

## TC-3-BETA-03 — BLIK and Przelewy24

**Preconditions:** both methods active on the account from TC-3-BETA-01 or 02.

**Steps:**

1. Buy a course with BLIK, and another with Przelewy24 (Stripe's test page: "Authorize test payment").
2. Refund both from the panel and stay on the order's page.
3. Reload after Stripe's event `refund.updated` or `charge.refunded`.

**Expected result:**

- (1) The ThankYou page confirms the payment and the access email comes.
- (2) If Stripe has not finished the refund, the history says "czeka na potwierdzenie Stripe" and the order stays "Opłacone".
- (3) "Zwrócone", the access is closed, the buyer has the refund email.

## TC-3-BETA-04 — The message about a failed refund

**Mockup:** `OrderDetail`

**Preconditions:** an order whose refund failed (the last test of TC-3-BETA-01, or a payment with the card `4000 0000 0000 5126`, refunded; wait a few minutes).

**Steps:**

1. Open the order in Polish, then in English; use a screen reader.
2. Refund it again.

**Expected result:**

- (1) Under the heading: "Stripe nie zdołał zwrócić …" with what to do; the screen reader reads it as an alert. The history entry says "Stripe nie zwrócił …". The buyer has access again.
- (2) While the new refund is on its way and after it, the message is gone; the failed one stays in the history.

## TC-3-BETA-05 — A payment disputed at the bank (ADR 0048)

`pnpm test:stripe` (TC-3-BETA-01) covers this case in Polish, with the evidence sent through Stripe's API. By hand: the English texts, the screen reader and Stripe's dashboard.

**Preconditions:** Stripe in test mode with the webhook of the checklist below; a course for sale. Mockup: `OrderDetail.dc.html` (no dispute in it).

**Steps:**

1. Buy the course with the test card `4000 0000 0000 0259` (Stripe opens a dispute at once). Open the order in Polish and in English; use a screen reader.
2. In Stripe's dashboard open the dispute and submit the evidence text `losing_evidence`. Reload the order after a moment, and sign in as the buyer.
3. Repeat step 1 with another email and submit `winning_evidence`.

**Expected result:**

- (1) Under the heading: "Kupujący zakwestionował w banku płatność …" with what to do, read as an alert; the same in English. "Zwróć środki" is gone, the history has the dispute, and the buyer still has access.
- (2) "Spór o … przegrany" with the note about the invoice; "Dostęp zamknięty po przegranym sporze" next to the status. The buyer no longer opens the course. The revenue at the top of "Zamówienia" is lower by the amount.
- (3) The message is gone, the history says "zakończony bez straty", and the buyer keeps the access.

## TC-3-BETA-06 — A code is not blocked by an unpaid order (ADR 0048)

**Preconditions:** a coupon for one use per person.

**Steps:**

1. In a private window go to the payment step with the code and `qa+blok@example.com`, and leave it unpaid.
2. In another private window buy with the same code and email.
3. Try to pay in the first window.

**Expected result:** (2) the code works and the order is paid; the first order is not in "Wszystkie". (3) Stripe refuses the payment; nobody is charged.

## TC-3-BETA-07 — The email for a free product has no name

**Steps:** claim a free product that asks for a confirmation, from the cart and from a page's form, in Polish and in English, with any name; open the emails in Mailpit.

**Expected result:** "Cześć," or "Hi," without the name; after confirming, Kursanci shows the typed name.

## Checklist before the beta

**Stripe (production)**

- [ ] The webhook of the installation (or of each platform with its own keys) sends: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `charge.refunded`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `customer.subscription.deleted`, `account.updated`.
- [ ] One real purchase of a few złoty with a card and one with BLIK, both refunded.

**Installation**

- [ ] `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY` are generated for this installation and kept outside it: without `ENCRYPTION_KEY` the stored provider keys cannot be read.
- [ ] `TRUSTED_PROXIES` names the proxy, the proxy appends to `X-Forwarded-For`, and the app cannot be reached around it: the limits per client depend on it.
- [ ] HTTPS on the app's address and on the platforms' subdomains.
- [ ] A database backup exists and was restored once.
- [ ] Emails arrive in Gmail and Outlook, not in spam (SPF, DKIM, DMARC).
- [ ] The worker runs and restarts by itself: without it no access, email or invoice follows a payment.

**Law (a lawyer)**

- [ ] The texts of the consents and of the withdrawal waiver (ADR 0042).
- [ ] What happens to consents when an account is deleted, and refusing a deletion while installments are unpaid (ADR 0041, 0042).

**By hand, until built**

- [ ] The creator knows that a dispute at the buyer's bank (chargeback) is answered in Stripe's dashboard, and that a lost one closes the access but does not correct the invoice (ADR 0048).
