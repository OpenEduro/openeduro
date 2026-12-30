# Test cases — 3 Before the private beta

What must be true before the first real buyers (PLAN Phase 3 "Done when", ADR 0045). The first case is one command; the rest needs a person, a bank app or a decision.

## TC-3-BETA-01 — The sale on Stripe itself (`pnpm test:stripe`)

**Preconditions:** a Stripe account in test mode (or a sandbox) that is **not** used for anything else, the Stripe CLI, `docker compose up -d --wait`.

**Steps:**

1. In the repository's root create `.env.stripe-test` (git-ignored) with the account's test keys (Developers → API keys):
   ```
   STRIPE_TEST_SECRET_KEY=sk_test_…
   STRIPE_TEST_PUBLISHABLE_KEY=pk_test_…
   ```
2. Run `pnpm test:stripe`. With other ports: `POSTGRES_PORT=5442 pnpm test:stripe`.
3. Put a key starting with `sk_live_` into the file and run it again; then restore the test key.

**Expected result:**

- (2) All tests pass: the keys are accepted in the panel; a purchase with a coupon and an offer opens both courses and a whole refund closes them; a purchase in 3 installments starts a plan; a refund on its way counts once it succeeds; a refund that fails shows the message and can be made again. The last one waits a few minutes for Stripe.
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

## Checklist before the beta

**Stripe (production)**

- [ ] The webhook of the installation (or of each platform with its own keys) sends: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `charge.refunded`, `refund.updated`, `refund.failed`, `customer.subscription.deleted`, `account.updated`.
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

- [ ] The creator knows that a payment disputed at the bank (chargeback) does not close the access: it has to be refunded or closed by hand.
