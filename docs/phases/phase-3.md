# Phase 3 — Sales: development log

What was actually built in Phase 3 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-07 — 3 Payments module

- **Item:** Phase 3, "Payments module". Developer's decisions while planning (ADR 0030): D1 Stripe Connect with full-dashboard accounts and no fee; D2 a platform's own keys on an installation without a Connect platform (invariant 9 reworded); D3 the course's price is what is sold; D4 our own checkout page with Stripe's Payment Element; D5 installments by card as a subscription that ends, access closed when a plan is given up; D6 refunds by the module and Stripe's webhook, the dialog later; D7 a Stripe stub for e2e. One PR.
- **Change:** PR (this branch, `feat/3-payments-module`).
- **Built:**
  - `@openeduro/payments` (`modules/payments`): tables `payment_account`, `payment_order`, `payment_order_item`, `payment_charge`, `payment_event` (RLS); account states and methods from Stripe; Connect onboarding (`connectStripe`) and own keys (`saveStripeKeys`, sealed with `ENCRYPTION_KEY`, never replacing a linked account); `startCourseCheckout` (Checkout Sessions, numbered orders, BLIK only in PLN, installments by card), `confirmCheckout` and `checkoutOrder` for the ThankYou page (the order row locked against Stripe's event), `refundOrder`, `purchasedCourses`, `cancelPlatformSubscriptions`; Stripe webhooks for Connect and own keys (`receiveConnectWebhook`, `receiveKeysWebhook`: signature, the account's platform, each event kept once) handled by a job that reads Stripe again; events `payments.order-paid`, `order-refunded`, `order-canceled`; the Stripe gateway over `stripe` 23.2 (MIT) and an in-memory fake (`@openeduro/payments/testing`).
  - `@openeduro/courses`: a course's price (amount, currency, compare-at price, installments) with `setCoursePrice` and `coursePrice` (with its visibility: a private course is not sold).
  - `@openeduro/enrolments`: `followPurchase` (opens a paid course with the welcome email, extends it, closes it when nothing pays); `lockCourse` exported.
  - `@openeduro/app`: the payments module installed; `purchaseAccessModule` joins orders and enrolments.
  - `@openeduro/pages`: `checkout` and `thank-you` reserved.
  - `apps/web`:
    - `/admin/settings/payments` (`SettingsPayments`: the account's state, "Połącz Stripe", the methods, or the own keys form with the webhook address); the onboarding step "Płatności" (also on its own, `?step=payments`, where Stripe returns); the setup task "Połącz Stripe"; "Cena" in `CourseSettings`;
    - `/checkout/<course>` and `/thank-you` on the platform's address (`Checkout`, `ThankYou`) with `@stripe/stripe-js` 10.5 (MIT);
    - `POST /api/webhooks/stripe` and `/api/webhooks/stripe/[tenantId]`; `lib/payments.ts`, `lib/request-body.ts` (shared with the Bunny webhook).
  - Infrastructure: a Stripe stub for e2e (`e2e/stubs/stripe.ts`, `STRIPE_API_URL` on loopback only, set by `scripts/ci/local.sh`).
  - ADR 0030; CLAUDE.md invariant 9; PLAN 3 "Payments module" ticked; `.env.example` has `STRIPE_*`.
- **Tests:**
  - `modules/payments/test` (rules, signatures, accounts and own keys, orders, checkout and its confirmation under concurrency, installments, refunds, cancelled plans, the deletion, webhooks, isolation), `modules/courses/test/price.test.ts`, `modules/enrolments/test/purchases.test.ts`, `packages/app/test/purchases.test.ts`, `modules/pages/test/rules.test.ts`.
  - `apps/web/lib/payment-forms.test.ts`, `price-forms.test.ts`, `checkout-forms.test.ts`, `request-body.test.ts`, `site-routing.test.ts`.
  - E2E: `apps/web/e2e/payments.spec.ts` (linking Stripe, a course's price, a purchase by card and the course opening with the welcome email, installments, courses not for sale, unsigned webhooks), `e2e/fresh-install/onboarding.spec.ts` (the step "Płatności", the setup task, linking from the step on its own).

  Written first and seen failing, except the screens, whose e2e was written with them.
  - Manual: `docs/test-cases/3-payments.md` TC-3-PAY-01 … 09 (Stripe in test mode).

- **Review** (`security-reviewer` on the module, webhooks and checkout; `typescript-reviewer` on everything); no critical security findings.
  - **Fixed:**
    - refunding an installment plan stopped it before the refunds, so a failed refund left the order `canceled` and impossible to refund; refunds now go first, a given-up plan is refundable, and the order ends `refunded` in either order of Stripe's events;
    - `cancel_at` added whole months, so a plan started on the 29th–31st took one installment too many;
    - Stripe's answer to limiting a plan could roll back a kept payment while the plan kept charging; the order's job limits it now, and the last installment stops a plan that was not limited;
    - an event whose job ran out of retries was never handled, as later deliveries were dropped;
    - invoices counted without a lock, and the first one twice when the checkout had no payment on record;
    - a refund of an order without a recorded payment did nothing and said nothing;
    - the numbering lock was held while Stripe created the checkout; two presses of "Połącz Stripe", or a failed onboarding link, could leave Stripe accounts behind;
    - one refused cancellation stopped the platform's other plans from being cancelled on its deletion;
    - Stripe's webhook route failed in production: its bundle has its own copy of the modules, and the one event bus was made from another's (one bus per copy now, like the database);
    - the checkout lost the focus between its steps; the payment pages could be framed by other sites.
  - **Accepted (ADR 0030):**
    - a buyer may pay twice for a course: refusing would tell anyone who types an email whether that person bought it;
    - abandoned checkouts leave pending orders and accounts (`checkout.session.expired` is not handled yet);
    - the e2e stub listens like the Bunny stub and is never part of a deployment; `STRIPE_API_URL` only accepts loopback;
    - with own keys, the creator's webhook secret is not checked with Stripe: forged events reach only their own platform, and the job reads every event again from Stripe.
- **Deviations:**
  - `SettingsPayments` without the invoice data (invoicing) and without choosing methods: Stripe's active capabilities decide them.
  - `Checkout` without the company fields, coupon, cart offers and the creator's legal links (their PLAN 3 items); Stripe's Payment Element instead of the own BLIK field and bank picker (D4).
  - `ThankYou` without setting a password: the buyer is not signed in there; the welcome email signs them in.
  - The checkout's waiver is required; the order's time records when it was given (its text with the legal links item).
- **Follow-ups:**
  - Phase 3: cleaning up abandoned checkouts and `checkout.session.expired`; limiting how often a checkout can be started; disputes and failed asynchronous payments (`async_payment_failed`) closing the course; the refund dialog in `OrderDetail`.
  - After merging: run `pnpm install` and `pnpm db:migrate` (new tables, the course's price, a new job queue), set `STRIPE_*` from `.env.example` (or leave them empty and paste own keys), then restart `pnpm dev`.

## 2026-12-07 — 3 Products module

- **Item:** Phase 3, "Products module". The developer's decisions while planning (ADR 0032):
  - D1: files and bundles now; subscriptions with the community module (Phase 6) and consultation packages with booking (Phase 5).
  - D2–D3: a products module, and payments that sell what the caller gives them.
  - D4: one creator panel for courses and products.
  - D5: one cart in the browser, priced by the server.
  - D6: product files up to 2 GB.
  - D7: free products with an optional double opt-in.
  - D8: no minimum or maximum price of the app's own; installments for products.
  - D9: the subscription lifecycle is recorded for later.
- **Change:** PR (this branch, `feat/3-products-module`).
- **Built:**
  - `@openeduro/products` (`modules/products`):
    - tables `product`, `product_file`, `product_bundle_item`, `product_access`, `product_free_claim` (RLS);
    - creation through the usage gate; files and bundle items; status and sale window; activation rules;
    - access that follows purchases (manual and free access stay);
    - free claims (a token hash, 24 h, 3 an hour per email and product);
    - `bundlesContaining`, `productAccess`, `exportProducts`.
  - `@openeduro/payments`:
    - `startCheckout` for a cart of `SaleItem`s, with installments when every item has them;
    - `purchasedItems`, `salesCounts`, `paidAtFor`, `exportOrders`;
    - each order item's position (migration); no dependency on courses.
  - `@openeduro/courses`: no minimum or maximum price; list rows carry the price and the creation date.
  - `@openeduro/files`: the purpose `product` (PDF, EPUB, ZIP, MP3, 2 GB, in parts).
  - `@openeduro/auth`: the access email's product wording.
  - `@openeduro/app`:
    - `saleItems` (the catalog) and `catalogList` (the panel);
    - purchase access for courses, products and bundles (a course stays open while any order pays for it);
    - the product access email job.
  - `apps/web`:
    - the "Produkty" panel (`/admin/products`; "Kursy" gone from the sidebar, `/admin/courses` redirects);
    - the product editor (`/admin/products/new`, `/admin/products/<id>`);
    - the cart at `/checkout` (localStorage ids, server prices, `?add=`, the old course address redirects);
    - free claims with the confirmation page `/checkout/confirm`;
    - "Twoje produkty" in `/learn` and downloads at `/learn/products/<id>/files/<file>`;
    - products and orders in the data export;
    - `lib/cart.ts`, `lib/claim-limit.ts`, `lib/mailer.ts`, `lib/product-forms.ts`.
  - ADR 0032; PLAN 3 "Products module" ticked; subscriptions and consultation packages moved in PLAN.
- **Tests:**
  - Modules:
    - products (rules, products, content, access, claims, export, isolation);
    - payments (carts, installments of a cart, `paidAtFor`, sales counts, export);
    - courses (prices without limits);
    - files (the product purpose);
    - auth (the product email);
    - app (catalog, catalog list, purchase access with bundles, the product email job).
  - Web: `cart`, `claim-limit`, `product-forms`, `price-forms`.
  - E2E:
    - `products-panel.spec.ts`, `products-editor.spec.ts`, `products-purchase.spec.ts`;
    - `payments.spec.ts` through the cart;
    - the course, shell, students, auth-screen and fresh-install specs with the new navigation.
  - Manual: `docs/test-cases/3-products.md` TC-3-PROD-01 … 07.

- **Review** (`security-reviewer` and `typescript-reviewer`): no critical or high security findings.
  - **Fixed:**
    - the cart could change while its payment was open, and the payment charged the old cart;
    - removals could race; a cart could hold two currencies; the plan stayed on installments after they were gone; free items took a cart's installments away;
    - the claims' per-client limit trusted any `X-Forwarded-For` and never forgot a client; one request could email a confirmation per product; a confirmation pressed twice could say "invalid";
    - downloads asked only for a session, not one of the platform's people;
    - focus after a free claim, a link to the products on ThankYou.
  - **Accepted (ADR 0032):** see its "Accepted after review" list.
- **Deviations:**
  - `ProductList` and `CourseList` became one "Produkty" panel (developer's decision), with a "Dodano" column for sorting by date.
  - `Checkout` is a cart; `ProductEditor` has no subscription or consultation kinds; `LeadMagnet` texts only (its page comes in Phase 4).
- **Follow-ups:**
  - deleting expired free claims;
  - ProductBuyers and StudentDetail grants (with bundles' courses);
  - coupons and cart offers;
  - storefront and product pages;
  - MailerLite tags;
  - a resumable upload after a closed tab.
  - After merging: run `pnpm install` and `pnpm db:migrate` (new tables, the order item position, new job queues), then restart `pnpm dev`.
