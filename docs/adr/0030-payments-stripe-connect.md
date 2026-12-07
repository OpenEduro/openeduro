# 0030 — Payments: Stripe Connect, own keys and course sales

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

PLAN 3 starts sales with the payments module: Stripe Connect onboarding with its states, the onboarding step "Płatności" and the setup task "Połącz Stripe" (ADR 0014), checkout with card, BLIK and Przelewy24, refunds, installments by card, and cancelling students' plans when a platform's deletion is scheduled (ADR 0015, 0017). Invariant 9 promises that creators' revenue goes to their own Stripe account with no fee. Enrolments (ADR 0028) must follow what is paid, while neither module reads the other's tables.

What we found out while planning:

- Stripe marks the Standard, Express and Custom account types as legacy; the same accounts are now described with controller properties.
- BLIK supports recurring payments only as a separate capability; Przelewy24 may be refused for education merchant codes (MCC 8241–8299).
- Stripe has no native card installments for Poland, so installments are a subscription that ends.
- Stripe.js does not load offline, so e2e needs a stub.
- A self-hosted installation would need its own Connect platform to use Connect at all.

The developer approved the plan with decisions D1–D7 below (one PR).

## Decision

**Accounts (D1).** Each platform links its own Stripe account through the installation's Connect platform (`STRIPE_SECRET_KEY`):

- Accounts are created with controller properties equal to a Standard account: Stripe fees paid by the account, Stripe responsible for losses, the full Stripe dashboard (`fees.payer=account`, `losses.payments=stripe`, `stripe_dashboard.type=full`).
- Onboarding goes through Account Links. Someone who already has a Stripe account gets a new one that reuses their verification data (networked onboarding); linking an existing account through OAuth is not used, as Stripe advises against it for new platforms.
- Payments are direct charges on the connected account (the `Stripe-Account` header), with no application fee.
- The account's state is `not-connected`, `verifying`, `connected` or `needs-action`, from Stripe's requirements and capabilities; the methods offered are the active capabilities (card, BLIK, Przelewy24).

**Own keys (D2).** An installation without a Connect platform (a self-hosted single creator) takes the platform's own Stripe keys instead:

- The secret key, publishable key and webhook secret are checked with Stripe, then the secrets are sealed with `ENCRYPTION_KEY` (like the Bunny keys, ADR 0025).
- The platform's own webhook is `/api/webhooks/stripe/<platform id>`, checked with its own secret; a platform without keys answers like a wrong signature.
- The same code runs in both modes; only who the calls act for changes. A platform linked through Connect cannot switch to own keys (its orders are refunded on its account).
- Invariant 9 now says that revenue goes only to the creator's own Stripe account, through Connect or their own keys.

**What is sold (D3).** A course's price lives in the courses module: amount in minor units, currency (PLN or EUR), an optional compare-at price and an optional 2–12 installments. The smallest price is 2 zł or 0.50 €, also per installment. Only a published course that is not private is sold. Products (ebooks, bundles, subscriptions) come with the products module.

**Checkout (D4).**

- Our own page on the platform's address, `/checkout/<course address>`, with Stripe's Payment Element over Checkout Sessions (`ui_mode: elements`). Stripe shows the methods the account takes: BLIK only in PLN, installments by card only. The mockup's own BLIK code field and bank picker are replaced by Stripe's form.
- The buyer gives their email and name and ticks the waiver of the 14-day withdrawal right (required for digital content given at once). They become a student of the platform (`ensureStudent`, ADR 0028) when the checkout starts; nothing tells whether the email had an account.
- Stripe returns the buyer to `/thank-you?session_id=…`. That page confirms the order from Stripe at once (`confirmCheckout`) without waiting for the webhook; the order row is locked, so the buyer's return and Stripe's event confirm it once.
- `checkout` and `thank-you` are reserved first segments of the platform's address (the pages module refuses them). Other sites may not frame them, and search engines skip them.

**Installments and subscriptions (D5).** Installments are a subscription on the buyer's card, split into equal monthly parts (the first takes what does not divide). Once the payment is kept, the order's own job ends the plan halfway into the month after its last installment (`cancel_at`, clamped to the month's length, so a plan started on the 31st takes no extra installment); the last installment's invoice also stops a plan Stripe was not able to limit. When Stripe cancels a plan with installments still unpaid, the order is `canceled` and the course closes. Subscription products come with the products module; the webhooks of invoices and the cancellation on a platform's deletion are already here.

**Refunds (D6).** `refundOrder` refunds every charge of an order first, then stops an unfinished plan, so a refund that failed can be tried again; a plan Stripe gave up on can still be refunded. The order follows Stripe's `charge.refunded` and `customer.subscription.deleted`, so a refund made in Stripe's dashboard counts too; it is `refunded` once every payment is refunded and nothing more will be paid, whatever order the events come in. A whole refund closes the course, unless another order of the buyer still pays for it or the creator added the student by hand. The refund dialog comes with the creator screens (`OrderDetail`).

**Webhooks and events.**

- `/api/webhooks/stripe` takes the Connect platform's events (`STRIPE_WEBHOOK_SECRET`). The signature is checked with Stripe's scheme (HMAC-SHA256, five minutes, constant time); bodies over 512 KB are refused.
- The account's platform comes from the account's metadata (set when the account is created) and is checked against the platform's own record, inside its tenant transaction. A `SECURITY DEFINER` lookup was not used: `FORCE ROW LEVEL SECURITY` applies to the owner too.
- Each event is kept once in `payment_event` (by Stripe's event id) and handled by a job, which reads the event and its object again from Stripe; nothing from the delivery is trusted. An event still not handled a minute after it arrived (its job's retries ran out) is handed to a new job when Stripe delivers it again.
- No database lock is held while Stripe answers a checkout: the session is made first, then the order takes its number.
- Payments emit `payments.order-paid`, `payments.order-refunded` and `payments.order-canceled` with the order id only. `@openeduro/app` composes the purchase access: it reads `purchasedCourses` and calls enrolments' `followPurchase`, which opens the course with the welcome email (source `purchase`, the course's access days from the payment), extends it, or closes it. Neither module depends on the other. A paid course opens even when its capacity is reached.
- On `organization.deletion-scheduled` a job stops the platform's unfinished installment plans.

**Tests (D7).** Modules run against an in-memory Stripe (`@openeduro/payments/testing`). E2E runs against an HTTP stub of Stripe's API (`STRIPE_API_URL`, accepted only on loopback) that signs its webhooks and has test-only endpoints for finishing onboarding and paying; the checkout then pays through the stub instead of Stripe.js. Real Stripe test mode is covered by the manual test cases.

**Dependencies.** `stripe` 23 (server) and `@stripe/stripe-js` 10 (browser), both MIT.

## Alternatives considered

- **Express or Custom accounts:** the platform would pay Stripe's fees and carry losses, and creators would not own a full Stripe account, against "your business belongs to you".
- **OAuth to link an existing account:** Stripe advises against it for new platforms; networked onboarding reuses the verification data.
- **An application fee:** contradicts invariant 9.
- **Connect only, also for self-hosting:** every self-hosting creator would have to run a Connect platform of their own.
- **Stripe's hosted or embedded Checkout page:** less of the platform's brand on the page; the mockup has our own page.
- **Payment Intents with our own order logic:** Checkout Sessions already handle BLIK, Przelewy24's redirects and subscriptions for installments.
- **Native card installments:** not offered in Poland.
- **A `SECURITY DEFINER` function to find an account's platform:** blocked by `FORCE ROW LEVEL SECURITY`; the metadata, checked against the platform's own record, needs no table without RLS.
- **Creating the buyer's account only once paid:** orders would have no user until the job runs; deferred (see Consequences).

## Consequences

- New settings: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` and `STRIPE_WEBHOOK_SECRET` for a Connect installation; without them, creators paste their own keys. `STRIPE_API_URL` is for the e2e stub only.
- A checkout that is never paid leaves a pending order and a student account without a course. Cleaning up old pending orders and limiting how often a checkout can be started are follow-ups.
- The waiver is required before every order, and the order's time records when it was given; storing the consent's text with it comes with the creator's legal links and marketing consent (PLAN 3).
- Przelewy24 may not be offered to education merchants; the checkout shows only what Stripe activates.
- Stripe.js loads from `js.stripe.com`; a future Content-Security-Policy must allow Stripe's script and frames.
- Invoices, coupons, offers in the cart, order and subscription screens, and transactional emails other than the welcome are their own PLAN 3 items.
