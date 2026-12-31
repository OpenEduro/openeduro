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

## 2026-12-07 — 3 Invoicing

- **Item:** Phase 3, "Invoicing" (ADR 0033). The developer's decisions while planning:
  - no KSeF integration of our own: documents are issued by the creator's invoicing service (Fakturownia, inFakt, wFirma);
  - nothing is issued without a connected service: a setup task and a CSV of paid orders instead;
  - wFirma's application key and other keys are entered in the panel by the platform's owner or admin;
  - VAT rates 23/8/5/0/zw plus the platform's own;
  - corrections on every refund;
  - a temporary documents list in "Płatności i faktury";
  - the sales record of unregistered activity without a revenue-limit warning (the limit changes every year).
- **Change:** PR (this branch, `feat/3-invoicing`).
- **Built:**
  - `@openeduro/invoicing` (`modules/invoicing`):
    - tables `invoicing_connection` (keys sealed), `invoicing_settings`, `invoicing_vat_rate`, `invoicing_buyer`, `invoicing_document` (RLS; migrations `Migration20261207140555InvoicingInit`, `…DocumentInFlight`, `…DocumentAccount`);
    - adapters for Fakturownia, inFakt and wFirma (plain `fetch`, answers checked, no redirects, base addresses overridable only on localhost), with fakes in `./testing`;
    - documents as steps claimed in short transactions with the service called outside them; retries; inFakt polling; documents of uncertain fate marked "niepotwierdzone" for inFakt; corrections waiting for their invoice; documents bound to the service account;
    - what the checkout offers (`billingOffer`), billing data per order, export.
  - `@openeduro/payments`: `payments.order-refunded` also for partial refunds (agreed with the payments session); `paidOrders` and `ordersByIds`.
  - `@openeduro/app`: issuing on `order-paid` and corrections on `order-refunded`, the checkout's offer and billing save, the documents list, the sales record and its CSV, the paid-orders CSV (366 days, 10,000 orders at most).
  - `apps/web`:
    - "Płatności i faktury" with the sections "Dane do faktur" (the seller data form reused, exemption basis, default rate), "Stawki VAT", "Program do faktur", "Dokumenty" (status, reason, link, "Ponów" with a confirmation for unconfirmed documents), "Eksport CSV" and "Ewidencja sprzedaży";
    - the setup task "Podłącz program do faktur";
    - the checkout's "Kupuję jako" with company data or "Chcę fakturę"/"Chcę rachunek", only when a document would be issued;
    - `invoicing` in the data export;
    - `RadioCards` puts its error on the radio that takes focus.
  - ADR 0033; PLAN 3 Invoicing ticked.
- **Tests:**
  - `modules/invoicing/test` (rates, schemas, allocation and rounding, the three adapters against fakes, settings, billing, documents and jobs incl. ambiguous answers, stale claims, corrections after a late invoice, account changes, isolation), `modules/payments/test` (partial refunds, `paidOrders`, `ordersByIds`), `packages/app/test` (issuing, corrections, the offer, the sales record and CSVs), `packages/ui` (radio cards), `apps/web` unit tests. Written first and seen failing.
  - E2E: `e2e/invoicing.spec.ts` (settings, rates, connecting the three services, a company's invoice and a partial refund's correction, a person without an invoice, a refusal and "Ponów", an unconfirmed inFakt document, CSVs, the data export, axe) with stubs of the three services (`e2e/stubs/invoicing.ts`); `e2e/fresh-install/onboarding.spec.ts` (an unregistered seller: no "Firma", a receipt, the sales record and its CSV); `payments.spec.ts`, `products-purchase.spec.ts`, `courses.spec.ts`, `dashboard-account.spec.ts` adjusted.
  - Manual: `docs/test-cases/3-invoicing.md` TC-3-INV-01 … 10 (real service accounts).
- **Review** (`security-reviewer`, `typescript-reviewer`, `react-reviewer`):
  - Fixed:
    - duplicate inFakt documents after a lost answer;
    - transactions held during calls to the services;
    - a silent "zw" when the default rate or the exemption basis was missing;
    - corrections giving up while their invoice was still being issued, and not resumed after it;
    - documents sent to another account after reconnecting;
    - the checkout trusting the browser about what is offered;
    - inFakt correction rounding;
    - free lines handled differently per service;
    - order reads one by one;
    - the sales-record CSV in the web layer;
    - focus and announcements in the settings sections;
    - the checkout's billing fields appearing after the page loaded;
    - CSV errors replacing the page.
  - Left: see follow-ups.
- **Deviations:**
  - No "Numeracja faktur" field (the service numbers documents) and no revenue-limit warning.
  - Documents are listed in the settings without a search until the Orders screens.
  - The checkout's billing offer reaches the form through a context set in `page.tsx`, so `cart.tsx` stays the coupons session's.
  - Every document states "card" as the payment method.
- **Follow-ups:**
  - The adapters' unverified details against real accounts (TC-3-INV-02/03): wFirma's key headers, Fakturownia's correction positions, inFakt's net amounts.
  - Documents for subscription renewals; a correction when an installment plan is given up; refund dates for the sales record.
  - The worker's job transaction stays open (idle) during calls to the services.
  - inFakt's account identity is only production or sandbox.
  - The rate limit on starting a checkout (the coupons PR, agreed).
  - The status moves to the Orders and OrderDetail screens.
  - After merging: run `pnpm db:migrate` (new tables, two migrations, new job queues), then restart `pnpm dev` and the worker. For the services' e2e stubs, local runs need `FAKTUROWNIA_API_URL`, `INFAKT_API_URL`, `WFIRMA_API_URL` (localhost) — `local.sh` sets them.

## 2026-12-14 — 3 Coupons and cart offers

- **Item:** Phase 3, "Coupons" and the "Dodaj do koszyka teraz" offers (ADR 0034). The developer's decisions:
  - the plan D1–D8 drafted with the payments session, taken over by this session;
  - a given-up installment plan keeps its coupon use;
  - a 100% coupon without limits only gets a warning;
  - chosen courses and products must exist when a coupon is saved;
  - one neutral refusal when the buyer is not on the list or has used the coupon.
- **Change:** PR (this branch, `feat/3-coupons`).
- **Built:**
  - `@openeduro/coupons` (`modules/coupons`): tables `coupon`, `coupon_use`, `coupon_offer` (RLS, migration `Migration20261214133557CouponInit`); coupons, quotes and uses under a lock per coupon, offers, export.
  - `@openeduro/payments`: an item's discount and the order's coupon code (migration `Migration20261214132917OrderDiscount`); an order discounted to 0 is paid without Stripe.
  - `@openeduro/app`: `cartSale`, `startCartCheckout`, `createCouponForPlatform`, the offers editor's reads and saves, coupon uses following payments' events.
  - `apps/web`:
    - Sprzedaż › Kupony (list, search, tabs, "Nowy kupon", "Zakończ teraz");
    - "Oferty w koszyku" in course settings and the product editor;
    - the checkout's coupon field, discount line and offers, with rate limits on codes and starts;
    - a free order goes straight to ThankYou;
    - `coupons` in the data export;
    - `expectAccessible` measures colours with the pointer at rest.
  - ADR 0034; PLAN 3 Coupons ticked.
- **Tests:**
  - `modules/coupons/test` (rules, rounding and allocation, limits incl. concurrency, offers, isolation), `modules/payments/test` (discounts, free orders), `packages/app/test` (cart, checkout, uses, invoices of discounted orders), `apps/web` unit tests. Written first and seen failing.
  - E2E: `e2e/coupons.spec.ts` (the Coupons screen, offers editor, checkout with a coupon and an offer, a free order, refusals, and Phase 3's "Done when": a course bought with a coupon and an offer on the Stripe stub, access, a full refund removing access and returning the use).
  - Manual: `docs/test-cases/3-coupons.md` TC-3-COU-01 … 06.
- **Review** (`security-reviewer`, `typescript-reviewer`, `react-reviewer`; AgentShield `/security-scan`: A, no findings):
  - Fixed:
    - uses counted in memory;
    - a percent rounding to 0 taking a use;
    - a free item unlocking offer prices;
    - the cart priced over the buyer's edit;
    - focus after coupon and offer changes;
    - the email-list oracle (one neutral refusal).
  - Left: see follow-ups.
- **Deviations:** no coupon editing (the mockup has none); offers are courses and products only (consultation packages come with bookings, Phase 5).
- **Follow-ups:**
  - Rate limits live in each process's memory.
  - Email aliases are not merged for per-person limits.
  - An unpaid checkout holds a use for 24 hours.
  - A refused attempt still creates the student account.
  - After merging: run `pnpm db:migrate` (two migrations).
- **Phase 3 "Done when":** covered by `e2e/coupons.spec.ts`; `/security-scan` run. Opening the private beta is the developer's call.

## 2026-12-14 — QA seed and the full manual regression

- **Item:** none of `docs/PLAN.md`: tooling for a manual run through Phases 1–3 before the private beta. Asked for by the developer.
- **Change:** PR (this branch, `chore/qa-seed`).
- **Built:**
  - `pnpm db:seed:qa` (`packages/app/src/cli/seed-qa.ts`, `qa-seed.ts`, `qa-catalog.ts`, `qa-data.ts`, `qa-assets.ts`): on top of `pnpm db:seed`, Akademia Anny's 5 courses (every state, PLN and EUR, installments, drip, a private and a draft course), 5 products (file, lead magnet, bundle, ended sale, draft), 6 coupons (active, scheduled, expired, an email list) and offers, students with progress, a comment and a product, two pages, invoice data; a second platform, Studio Bartka, with its owner, course and student. Seeding again adds nothing. Only through module functions, inside `withTenant()`.
  - `localAuthConfig()` (`packages/app/src/cli/local-only.ts`): the "local app only" guard of `pnpm db:seed`, shared by both seeds. `ensureStudentAccount()` split out of `seedDemoStudent()`; `seedAll()` also answers with the platform's id.
  - `docs/test-cases/regression.md`: setup on its own database `openeduro_qa`, the seeded data, a smoke run, the full run's data per test-case file, cross-module cases TC-REG-01 … 10, a results sheet.
- **Tests:** `packages/app/test/qa-seed.test.ts` (each seeded state, a second run adding nothing, the two platforms apart, every account signing in), `packages/app/test/local-only.test.ts` (local hosts allowed; a public host, a look-alike host and `NODE_ENV=production` refused). No e2e: nothing a browser observes changes; the seed's data is checked by hand through `regression.md`.
- **Deviations:** the CLI allows a second platform with its own `organizationPolicy` (the open-source app allows one, ADR 0014); only the QA seed does this.
- **Follow-ups:**
  - The seed links no Stripe account and no invoicing service: they need the tester's own test keys.
  - TC-REG-06 records the message for a cart in two currencies; there is no dedicated one yet.

## 2026-12-14 — 3 Creator screens: the products panel as a workspace

- **Item:** `docs/PLAN.md` 3 "Creator screens", the products part only (ProductList, ProductEditor, ProductBuyers). Orders, subscriptions, students and the other screens of the item stay open, so the item is not ticked. Decisions: [ADR 0035](../adr/0035-products-panel-workspace.md).
- **Change:** PR #45 (`feat/3-products-ux`).
- **Built:**
  - Modules: covers (`coverFileId`, files of purpose `image`), a long description (rich text through the builder's allowlist), `archivedAt` for courses and products; a product promo (`promoAmount`, `promoStartsAt`, `promoEndsAt`) that `productSale` applies, coupons on top; duplicates sharing media by reference counting (ADR 0025); delete only for items nobody bought and nothing refers to (bundles, coupons, offers); the buyers of a product with grants by hand, revoking (manual and free access only) and a resent link; saved views (`catalog_view`, 20 per person). Migrations `ProductWorkspace`, `CourseWorkspace`.
  - `@openeduro/app`: `deleteCatalogItem`, `duplicateCatalogItem`, `changeCatalogStatus`, `grantProductByHand`, `productBuyerRows`, `catalogStatus`.
  - `@openeduro/ui`: `Menu`, `Sheet`, `ConfirmDialog` (with typing to confirm), `Thumbnail`. `apps/web`: a tiptap `RichTextEditor`.
  - List: thumbnails, filters (status, price, on sale now, archive) inline on wide screens and in a sheet on phones, saved views, a row menu (edit, preview, copy the "Kup" link, duplicate, status, archive, delete), a bulk bar (status, archive, CSV of the selection), a CSV of the filtered list, cards below `md`, 20 rows a page.
  - Editor: one page of sections (Podstawy, Cena, Zawartość, Dostępność) with a sidebar (status, publish, the "Kup" link, sales, buyers, duplicate, archive, delete); a price preview (discount, installments, promo); sale and promo windows with times in the platform's zone and a countdown; a lead magnet locks its price fields. Course settings get the cover and long description.
  - Buyers screen: search, grant by email, revoke, resend (3 an hour per buyer), CSV.
  - QA seed: a product with a promo and a cover, an archived product (`regression.md`, TC-REG-11).
- **Tests:** module and app tests for each rule above (incl. tenant isolation of `catalog_view`), `lib` tests for filters, CSV, prices, windows and buyers, `packages/ui` tests for the new components. E2E: `products-panel.spec.ts` (row menu, bulk, delete, filters, views, CSV, phone), `products-editor.spec.ts` (sections, sidebar, lead magnet, promo, cover and long description), `products-buyers.spec.ts` (new), `products-purchase.spec.ts` (promo with a coupon), `courses.spec.ts` (cover and long description), `ui-composite.spec.ts` (the new components). Manual: `docs/test-cases/3-creator-screens.md` TC-3-CS-01 … 11.
- **Review:** `/code-review` with the TypeScript, React and security reviewers; every finding fixed (see ADR 0035, implementation notes): the link dialog's Enter and arrows, "Anuluj" and the long description, late search answers, two quick filter changes, double clicks, live regions, render-time clocks, the cover ticket, deletes racing bundle saves, enrolments and prerequisites, waiting free claims, the grant limit and the buyers page's access.
- **Full width (developer, 2026-12-15):** a new UI rule in `CLAUDE.md`: panel screens use the whole width, no `max-w-*` on page or section containers. Removed from the product screens and every other panel screen (settings, account, search, new course, course settings, program, lesson editor, setup list, onboarding); `e2e/onboarding-layout.spec.ts` and TC-1.6b now expect the onboarding card at full width.
- **Deviations:** selection is per page (no "every row of the filter"); single tiptap extensions instead of `starter-kit`. Both noted in ADR 0035.
- **Follow-ups:**
  - Select every row of the filter for bulk actions.
  - A promo price for courses.
  - The long description and the cover on public pages arrive with the storefront and product pages (PLAN 3 "Student and public screens").

## 2026-12-22 — 3 Transactional emails

- **Item:** PLAN 3 "Transactional emails" (ADR 0036). The developer decided:
  - our own HTML layout, with no email framework;
  - every email to students in the platform's brand;
  - the invoice stays with the invoicing service: it was first planned as our own email with the PDF, and reversed once it showed that the service already emails it (ADR 0033);
  - sends from jobs retried;
  - two emails per purchase, the confirmation and the access.
- **Change:** PR #46 (`feat/3-transactional-emails`).
- **Built:**
  - **`@openeduro/email`:**
    - the branded layout `renderStudentEmail`: tables and inline styles, a hidden preheader, the seller's footer, a text version, escaping, and a check of links and colours;
    - the student templates with PL/EN messages: login link, password reset, verification, course and product access, free-claim confirmation, and the order confirmation;
    - `EmailMessage.html`, which SMTP sends together with the text.
  - **`@openeduro/auth`:**
    - the `studentBrand` config callback (requests), a `brand` from jobs, and the default accent when the lookup fails;
    - `sendToStudent` for jobs;
    - old student templates removed.
  - **`@openeduro/invoicing`:** `orderDocumentPlan` and `INVOICING_PROVIDER_NAMES`, sharing their decision with `queueOrderInvoice`.
  - **`@openeduro/app`:**
    - `studentBrand(context)`, which the welcome jobs pass;
    - the `order-confirmation` module (job on `payments.order-paid`);
    - the web's auth gives the callback;
    - the free claim uses the template.
- **Tests:**
  - `packages/email`: the layout and every template, including escaping and English.
  - `packages/auth`: the brand on the sign-in link, reset and welcome, the fallback, and `sendToStudent`.
  - `packages/app`: the brand from the organization, the welcome job's HTML, and the confirmation with and without an invoice.
  - `modules/invoicing`: `orderDocumentPlan`.
  - E2E:
    - `payments.spec.ts`: the access email's HTML, the confirmation, and the installments line;
    - `students.spec.ts`: the login link's HTML;
    - `products-purchase.spec.ts`: wording.
  - Manual: `docs/test-cases/3-transactional-emails.md` TC-3-EM-01 … 08, and its row in `regression.md`.
- **Review:** the `typescript-reviewer` and `security-reviewer` agents found no CRITICAL or HIGH issues. The MEDIUM and LOW findings are fixed; see the ADR 0036 implementation notes, "Review fixes".
- **Deviations:** see the ADR 0036 implementation notes (no "(oferta)" marker, the transactional line's wording, and the subject without "i faktura").
- **Follow-ups:**
  - A logo in the header once files have public URLs.
  - The payment method on the confirmation once orders store it.
  - The consent to immediate supply on the confirmation, with "Creator's legal links".
  - Creators editing email texts, with the i18n overrides panel.
  - A reserved-name check for platform names, which are the student emails' sender name.
  - After merging: run `pnpm install`, then `pnpm db:migrate` (the job queue of `order-confirmation`), and restart the worker.

## 2026-12-22 — 3 Creator screens: orders, order detail and refunds

- **Item:** Phase 3, "Creator screens", the `Orders` and `OrderDetail` screens with the refund dialog (ADR 0037). Developer's decisions:
  - partial and full refunds; "Odbierz dostęp" only on a partial refund, unticked;
  - the payment method stored from now on;
  - abandoned and failed checkouts handled in this change;
  - a history built from the data the modules keep;
  - documents on the order and in the settings;
  - our own refund email.
  - One PR; the PLAN item stays open for `Subscriptions`, `Students` and `StudentDetail`.
- **Change:** PR #47 (`feat/3-orders`).
- **Built:**
  - **`@openeduro/payments`:**
    - the `payment_refund` table (RLS) and, on the order, `method`, `access_closed` and `ended_at` (migration `OrdersRefunds`);
    - the status `expired`, from `checkout.session.expired`; `checkout.session.async_payment_failed` moves to `failed`;
    - `refundOrder` with an amount, reason, description and access, reserved before Stripe is asked; `charge.refunded` confirms it, or keeps a refund made in Stripe's dashboard;
    - `listOrders`, `revenueSince`, `orderPayments`, and the refunds still to email;
    - a closed order no longer gives access (`GIVES_ACCESS`).
  - **`@openeduro/email`:** `refundEmail`, PL and EN.
  - **`@openeduro/enrolments`, `@openeduro/products`:** `courseAccessOf` and `productAccessOf` for the history.
  - **`@openeduro/app`:**
    - `orderView`: the order, its payments, documents and history;
    - the `refund-notice` module, a job on `payments.order-refunded` that emails each refund once.
  - **Web:**
    - `/admin/orders`: tabs, search, pages, cards on phones, the last 30 days and the CSV;
    - `/admin/orders/<id>`: details, documents, history, "Pobierz fakturę" and the refund dialog;
    - the documents list in "Płatności i faktury" links each row to its order.
- **Tests:**
  - `modules/payments`: refunds (partial, several, Stripe's own, an unconfirmed one, the plan stopped by Stripe's confirmation, tenant isolation of `payment_refund`), the list and its search, revenue, the method and ended checkouts.
  - `packages/email`: the refund email.
  - `packages/app`: the refund email job and the order's history.
  - `modules/enrolments`, `modules/products`: the access lookups.
  - `apps/web/lib/order-forms.test.ts`: the list's address, the dialog's checks and payload, the CSV.
  - E2E:
    - `orders.spec.ts`: the list, its tabs, search and CSV; the detail; the dialog's errors; a partial refund that keeps access, then the rest, which closes it, with both emails; an expired and a failed checkout;
    - `invoicing.spec.ts`: a document's row opens its order, with the invoice, the correction and the refund made in Stripe;
    - the Stripe stub: partial refunds, idempotency keys, the payment's method, and expired or failed sessions.
  - Manual: `docs/test-cases/3-orders.md` TC-3-ORD-01 … 09, and its row in `regression.md`.
- **Review:** the `typescript-reviewer` and `security-reviewer` agents found no CRITICAL issues. Fixed:
  - refund idempotency keys now come from the order's state, so a refund over several payments that failed halfway is retried without refunding its first parts twice;
  - the refund email job tells one refund per run under a row lock, so a failed send never resends an earlier one;
  - the item-title search is a subquery, not a capped list of ids.
  - a whole refund whose plan Stripe could not stop after the refunds left the plan running; the developer chose to stop it also from the `charge.refunded` job once everything paid is refunded (ADR 0037 implementation notes).
- **Deviations:** see the ADR 0037 implementation notes (orders are for owners and admins only; where the history lives).
- **Follow-ups:**
  - `Subscriptions`, `Students` and `StudentDetail` for the rest of the item.
  - The payment method on the order confirmation email (an ADR 0036 follow-up), now that orders store it.
  - Orders for members with a role that allows it, once roles exist.
  - Stripe's `refund.failed` (BLIK, Przelewy24): release the refund's reservation instead of leaving it waiting.
  - Match Stripe's refunds by their id instead of the oldest waiting panel refund.
  - A shorter Stripe client timeout: a refund holds the order's lock while it asks Stripe.
  - After merging: run `pnpm db:migrate` (the `payment_refund` table, the order's columns and the `refund-notice` job queue), and restart the worker.

## 2026-12-23 — License check on Linux

- **Item:** none of `docs/PLAN.md`: a fix for CI, which stopped at the license check on `main` and on pull requests.
- **Change:** PR (this branch, `fix/license-combine-errors`).
- **Built:** an approved exception for `combine-errors` in `packages/config/licenses.js`. The package (a dependency of `tus-js-client`, video uploads) is MIT by its `License.md`, but its `package.json` declares no license, and on Linux it is reported as `Unknown`. An exception can now name exactly one package (`name`), so another package without a license still fails.
- **Tests:** a case in `packages/config/test/licenses.test.ts`, written first and seen failing. Manual: TC-0-06. No e2e: nothing a browser can observe.
- **Deviations:** none.

## 2026-12-25 — 3 Creator screens: students, student detail and the CSV import

- **Item:** Phase 3, "Creator screens", the `Students` and `StudentDetail` screens, students in the panel search and the CSV student import moved from 2.3 (ADR 0038). Developer's decisions:
  - owners and admins only;
  - "active" means signed in or learned this month; "Zaległości" comes with `Subscriptions`;
  - "Wyślij e-mail" is a `mailto:` link;
  - paid access is closed only by a refund;
  - one course or product for a whole import, its welcome email off by default, and an existing student gets the tags and the access;
  - bookings, the marketing consent and deleting a student stay outside.
  - One PR; the PLAN item stays open for `Subscriptions`.
- **Change:** PR #50 (`feat/3-students`).
- **Built:**
  - **`@openeduro/students`** (new module): tags and the private note, the import with its rows and refusals (`student_profile`, `student_import`, `student_import_row`, RLS), and the CSV parser shared by the browser and the server.
  - **`@openeduro/auth`:** `studentPage` and `studentOf`; `ensureStudent` takes a name for a new account.
  - **`@openeduro/enrolments`:** `last_seen_at` on `student_activity`, ending a course access, and reopening an ended one with its progress.
  - **`@openeduro/payments`, `@openeduro/products`:** a buyer's orders and money spent; a student's product accesses.
  - **`@openeduro/app`:** the list, the search and the detail; granting and ending access, with the check for an order that pays; the `student-import` job, 50 rows at a time, then 50 emails a minute.
  - **Web:**
    - `/admin/students`: tabs, search, pages, the CSV and "Dodaj kursanta";
    - `/admin/students/<id>`: data, accesses, orders, tags and note;
    - `/admin/students/import`: preview, progress, report and the refused rows as CSV;
    - "Kursanci" in the panel search; every student in the data export; links from a course's students and from an order's buyer.
  - **Fixed on the way:** the product's buyers screen offered to take away access given by hand that the person had bought since.
- **Tests:**
  - `modules/students`: the parser and tags, profiles, imports, tenant isolation.
  - `modules/enrolments`, `modules/payments`, `modules/products`, `packages/auth`: the new reads, ending and reopening access.
  - `packages/app`: `student-panel.test.ts`, the list, the detail, access and the import.
  - `apps/web/lib`: `people.test.ts`; `product-buyers.test.ts` for access paid since.
  - E2E: `people.spec.ts` (list, dialog, detail, import, search, export, phone width, a student kept out); `orders.spec.ts` checks the buyer's page.
  - Manual: `docs/test-cases/3-students.md` TC-3-STU-01 … 10, and its row in `regression.md`.
- **Review:** the `typescript-reviewer` and `security-reviewer` agents found one HIGH issue and no CRITICAL ones. Fixed:
  - access given by hand, taken away and then bought stayed open after a refund (courses and products);
  - formulas after a semicolon in every CSV export, for spreadsheets that split on semicolons;
  - a file with a quote that never closes lost its rows without a word;
  - an import that stopped for good never emailed those it had added; a cap on an import's emails;
  - "Odbierz" stayed disabled after a partial refund had closed the bought access; an order whose access days ran out blocked it;
  - the focus after the dialogs.
- **Lint:** `pnpm lint` runs in two parts (`apps`, then the rest): one run needed more than its 8 GB of heap.
- **Deviations:** see the ADR 0038 implementation notes.
- **Follow-ups:**
  - `Subscriptions` for the rest of the item, with the "Zaległości" tab.
  - An e2e case for a member who is neither owner nor admin, once the panel can invite members; TC-3-STU-09 covers it by hand.
  - Refused import rows and those of a stopped import stay until someone closes the report; purge them after a set time.
  - "Dodaj kursanta" with the email of someone on the team says that they are already on the list.
  - A hosted edition: what an import may show about accounts that exist already (ADR 0038, "Accepted for now").
  - After merging: run `pnpm install`, `pnpm db:migrate` (three tables, a column, an index and the `student-import` job queue), and restart the worker.

## 2026-12-30 — Tooling: the e2e databases of `local.sh` can be set

- **Item:** tooling outside `docs/PLAN.md`, approved by the developer.
- **Change:** PR #51.
- **Built:** `scripts/ci/local.sh` takes `E2E_DATABASE_SERVER` (host and port) and `E2E_DATABASE_NAME` for its two e2e databases, and `POSTGRES_PORT` for every test. A name that does not end in `_e2e` stops the run before any check. The defaults are the addresses used before, so CI does not change.
- **Tests:** no automated test (the bash scripts have no test setup; the developer approved the exception). The full suite ran on its own port and e2e databases. Manual: TC-0-09.
- **Deviations:** none.
- **Follow-ups:** the e2e bucket (`openeduro-e2e`) is still shared by every run on the machine.

## 2026-12-30 — Fix: Stripe refused every checkout

- **Item:** a fix in Phase 3, "Payments module" (ADR 0030), approved by the developer. Every paid checkout, at once or in installments, ended with "Ten kurs nie przyjmuje teraz płatności" against Stripe itself.
- **Cause:** Stripe removed `payment_method_types` from new Checkout Sessions in API version 2026-09-30.endive; the `stripe` package uses a newer one. The type check missed it, because the parameters were spread into the call, and the e2e stub still took the old parameter.
- **Change:** PR #52 (`fix/3-stripe-allowed-methods`).
- **Built:**
  - checkouts limit the methods with `allowed_payment_method_types`; the parameters are now checked against Stripe's types;
  - a refused request logs Stripe's error type, code, parameter and request id, never its message, which may quote personal data.
- **Tests:** `modules/payments/test/stripe-client.test.ts` (new), written first and seen failing. The e2e Stripe stub refuses the old parameter like Stripe does, so the existing purchase specs cover the change. Manual: TC-3-PAY-05.
- **Deviations:** none.
- **Follow-ups:** the stub takes only what we wrote into it: run TC-3-PAY-05 … 08 against Stripe's test mode after each update of the `stripe` package.

## 2026-12-30 — 3 Creator screens: installments ("Raty") and overdue payments

- **Item:** Phase 3, "Creator screens", the `Subscriptions` screen, which closes the item, and the "Zaległości" tab of `Students` (ADR 0039). Developer's decisions:
  - installment plans only, named "Raty" until subscription products come with Phase 6;
  - an unpaid installment leaves access open for 14 days, then suspends it; paying opens it again;
  - cancelling stops the charges, with "Odbierz dostęp" ticked; a refund stays in the order;
  - our own emails, at the first failure and before access is suspended.
- **Change:** PR #54 (`feat/3-subscriptions`).
- **Built:**
  - **`@openeduro/payments`:** `invoice.payment_failed`; `installments.ts` (overdue orders, what to tell the student, cancelling, the list and its summary); the events `payments.installment-overdue` and `payments.access-changed`; unpaid invoices are voided when a plan is stopped; four columns on `payment_order`.
  - **`@openeduro/email`, `@openeduro/app`:** three emails and `installment-notice`; purchase access follows `payments.access-changed`; the students' tab.
  - **Web:** `/admin/subscriptions` with the tabs, the search and the dialog "Anuluj raty".
- **Tests:**
  - `modules/payments/test/installments.test.ts`; cases in `packages/app` (purchases, emails, students), `packages/email` and `apps/web/lib/plan-forms.test.ts`.
  - E2E: `installments.spec.ts` (list, unpaid installment, paying from the email, cancelling, access closed).
  - Manual: `docs/test-cases/3-installments.md` TC-3-INS-01 … 04.
- **Deviations:** a third email, when the creator cancels a plan: the mockup's dialog promises it.
- **Follow-ups:**
  - The student area says nothing of an overdue installment; it belongs to `StudentPurchases`.
  - The order's history shows neither the failed installment nor who cancelled the plan.
  - After merging: run `pnpm db:migrate` (four columns and new job queues), restart the worker, and add `invoice.payment_failed` and `invoice.voided` to the Stripe webhooks: the installation's Connect webhook and that of every platform with its own keys.

## 2026-12-30 — Fix: the second coupon's dialog vanished

- **Item:** a fix in Phase 3, "Coupons" (ADR 0034), approved by the developer. On a platform without coupons, "+ Nowy kupon" pressed right after the first coupon was saved opened a dialog that closed by itself, with what was typed, once the list arrived. `e2e/coupons.spec.ts` failed in CI now and then because of it.
- **Cause:** the dialog was part of its button in the empty state, which goes when the first coupon is in the list.
- **Change:** PR #53 (`fix/3-coupon-dialog`).
- **Built:** the Coupons screen keeps one dialog and both buttons open it, as on a course's students. Closed, the focus goes back to the button; after the first coupon, or when that button is gone, to the one above the list or to the heading.
- **Tests:** `e2e/fresh-install/onboarding.spec.ts`, "the first coupon", written first and seen failing: it holds the list back until the second dialog is open. Manual: TC-3-COU-07.
- **Deviations:** none.
- **Follow-ups:** `e2e/orders.spec.ts` ("the owner finds an order by its buyer") also failed in CI on 2026-12-23, for another reason; not looked into.

## 2026-12-30 — 3 Student and public screens

- **Item:** Phase 3, "Student and public screens" (ADR 0041). The developer approved D1–D7: simple product pages now, the catalogue at an address without a home page, installments paid but not cancelled by the student, and an account deletion confirmed by email that keeps orders and invoices and waits for unpaid installments. Legal links and marketing consent come as the next item.
- **Change:** PR #56 (`feat/3-student-public-screens`).
- **Built:**
  - **Modules:** export and deletion of one student's rows in `comments`, `enrolments`, `products` and `students`; `overduePayUrl` and `hasRunningPlan` in `payments`; `getCourseBySlug` in `courses`; `products` reserved in `pages`, with the migration `ProductsAddress`.
  - **`@openeduro/auth`, `@openeduro/email`:** links that confirm a deletion (hashed, one hour, single use), removing a student, emails for a changed address and a deletion in the platform's brand.
  - **`@openeduro/app`:** the catalogue and its items (`storefront.ts`); purchases, the copy of the data and the deletion (`student-account.ts`).
  - **Web:** `/courses`, `/courses/<address>`, `/products/<address>` with metadata, JSON-LD and the sitemap; 404 pages in the platform's look; `/learn/purchases`, `/learn/account` and the student area's side and bottom menu; a footer with the seller and a way to the catalogue from an empty cart.
- **Tests:**
  - `packages/app/test/student-account.test.ts`, `modules/pages/test/products-address.test.ts`, `apps/web/lib/store-seo.test.ts`; cases in `payments`, `auth`, `email` and `account-forms`.
  - E2E: `storefront.spec.ts` (new); `installments.spec.ts` pays the overdue installment from the purchases.
  - Manual: `docs/test-cases/3-student-screens.md` TC-3-STU-01 … 06.
- **Review:** `/code-review` found six defects, all fixed: access given back by a refund after the account was deleted, a failed email link shown as a changed address, "paid already" for an installment Stripe had no page for, a failed email counted against the limit of links, the save bar under the phone's menu, and the missing "free preview" label. The security review found nothing.
- **Deviations:** from the mockups, as decided: no photo, headline or number of students; no "Zmień kartę"; no notification switches.
- **Follow-ups:**
  - A lawyer should check that refusing a deletion while installments are unpaid is in line with GDPR.
  - The headline and photo of the catalogue come with `SettingsBrand`, and `SalesPage` with its own item (Phase 4).
  - After merging: run `pnpm db:migrate`. A page of the builder at `/products…` moves to `/products-<id part>`; links to it must be changed.
  - The panel's account page still shows a failed email link as a changed address.

## 2026-12-30 — 3 Legal links and marketing consent

- **Items:** Phase 3, "Creator's legal links" and "Marketing consent", as one change (ADR 0042). The developer approved D1–D7: selling goes on without links, a fixed marketing text, no consent for students added by hand, consents given with an order outlive the account, changed documents are not accepted again.
- **Change:** `feat/3-legal-consents`.
- **Built:**
  - **`@openeduro/consents` (new module):** the platform's two links; each consent with its text, links, language, place and time; consents that wait for an emailed confirmation; withdrawal, export and deletion.
  - **`@openeduro/app`, `@openeduro/email`:** links to the platform's own pages must be published; consents recorded with the order; the waiver and the documents in the order confirmation; the students' tab, the copy of the data and the deletion of an account.
  - **Web:** Ustawienia › Regulamin i zgody and its task in the setup list; the checkboxes of the checkout and of free products; "Nowości i oferty" in the student's account; the links in the footers of the public screens, the student area and the login.
- **Tests:**
  - `modules/consents/test/consents.test.ts`, `packages/app/test/consents.test.ts`, `apps/web/lib/legal-forms.test.ts`; cases in the students', account's, invoices' and emails' tests, `checkout-forms` and `people`.
  - E2E: `fresh-install/onboarding.spec.ts` (settings, a purchase, the email, the withdrawal), `products-purchase.spec.ts` (a free product's consent).
  - Manual: `docs/test-cases/3-legal-consents.md` TC-3-LEG-01 … 05.
- **Review:** `/code-review` found three defects, all fixed: a consent lost because it was tied to an abandoned order, a withdrawn consent brought back by an older emailed link, and no way for a team member to withdraw one.
- **Deviations:** the builder's pages get no links by themselves: their footer is the creator's (ADR 0026).
- **Follow-ups:**
  - A lawyer should check the texts, and D5–D7, before the private beta.
  - `LeadMagnet` (Phase 4) and the mailing integration (Phase 4b, `marketingUserIds`) use this module.
  - After merging: run `pnpm db:migrate` and restart the app and the worker.

## 2026-12-30 — Fix: the name typed at the checkout did not reach the account

- **Item:** a fix in Phase 3, approved by the developer. A buyer with a new account was greeted with the first part of their email, and the creator saw the same in Kursanci.
- **Change:** `fix/3-checkout-name`.
- **Built:** an account made from an email alone gets the typed name once the order is paid or the emailed link of a free product is confirmed. Not earlier: the name goes into the sign-in email, and anyone may type someone else's address at the checkout. A name the account already has stays, and an account with a password or a social login is never renamed.
- **Tests:** `packages/auth/test/students.test.ts`, `packages/app/test/purchases.test.ts`, `e2e/products-purchase.spec.ts`. Manual: TC-3-PROD-08.
- **Deviations:** none.
- **Follow-ups:** a free product without the emailed confirmation, and an order for 0, still leave the account unnamed, as nothing proves the address; the student sets the name in their account. Accounts already made keep their name until the next purchase.

## 2026-12-30 — 3 Before the private beta

- **Item:** Phase 3, "Done when" (ADR 0045). The developer approved D1–D4: the Stripe test is run by hand; it uses the platform's own keys; the refund follow-ups belong to this change; serious findings of the review are fixed here.
- **Change:** `feat/3-beta-readiness`.
- **Built:**
  - **`payments`:** refunds matched by Stripe's ids; a refund counts once it succeeded; one that failed gives its amount back, also after it succeeded, and the access opens again; shorter waits for Stripe while an order is locked. Migration `RefundParts`.
  - **Web:** a message on an order whose refund failed, and its entry in the history; the webhook hint names the new events.
  - **`pnpm test:stripe`:** `scripts/stripe/test.sh`, `apps/web/playwright.stripe.config.ts`, `apps/web/e2e-stripe/purchase.spec.ts`.
- **Security review of the sales area** (payments, webhooks, refunds, coupons and offers, products, invoicing, consents, orders, account deletion). Fixed: two items that offer each other could both be bought at the lower price; a buyer's data could start a formula in the CSV of paid orders in spreadsheets that split on semicolons. No way was found to get paid content for free, reach another platform's data, forge a webhook or refund without the role.
- **Tests:**
  - `modules/payments/test/refunds.test.ts`, `stripe-client.test.ts`; `packages/app/test/checkout.test.ts`, `invoices.test.ts`.
  - E2E: `orders.spec.ts` (a refund that did not reach the buyer).
  - Manual: `docs/test-cases/3-beta-readiness.md` TC-3-BETA-01 … 04 and the checklist.
- **Deviations:** none.
- **Follow-ups:**
  - `pnpm test:stripe` has not run with real keys yet: they are the developer's. Its steps in Stripe's own form may need changes after the first run.
  - After merging: run `pnpm db:migrate`, restart the app and the worker, and add `refund.updated` and `refund.failed` to the Stripe webhooks.
  - A lost dispute (chargeback) does not close the access.
  - The student's copy of their data has no billing data, coupon uses or free claims.

## 2026-12-31 — Sign-up closes once the installation has its platform

- **Item:** a change in Phase 3 before the private beta, approved by the developer (ADR 0047).
- **Change:** `fix/3-close-sign-up`.
- **Built:** with a platform in place, sign-up refuses everybody with the same answer, "Kontynuuj z Google" makes no new accounts, `/register` says that sign-up is closed and the login screen has no link to it. `signUpPolicy` in `@openeduro/auth` is the extension point for a hosted edition.
- **Tests:** `packages/auth/test/sign-up-policy.test.ts`, `packages/auth/test/google-two-factor.test.ts`, `apps/web/lib/auth-forms.test.ts`; e2e: `fresh-install/sign-up.spec.ts` (moved from `auth.spec.ts` and `auth-screens.spec.ts`; runs before `onboarding.spec.ts` creates the platform), `auth.spec.ts`, `auth-screens.spec.ts`, `fresh-install/onboarding.spec.ts`. Manual: TC-1.2b-12.
- **Deviations:** none.
- **Follow-ups:** a hosted edition must set `signUpPolicy` when it takes this version. Team invitations, when they arrive, must let an invited person create an account.

## 2026-12-31 — Disputes, unpaid coupon uses and names in unconfirmed emails

- **Item:** three follow-ups of the review before the private beta, approved by the developer (ADR 0048, D1–D3).
- **Change:** `fix/3-before-beta`.
- **Built:**
  - **`payments`:** disputes read from Stripe; a lost one closes the order's access, stops an unfinished plan and lowers the revenue; `abandonCheckout` expires an unpaid order. Migration `Disputes`.
  - **`coupons`, app:** a new checkout gives up the same person's unpaid orders with the code.
  - **Web, email:** messages and history entries on the order's page; the webhook hint names the new events; the free product's confirmation greets without a name.
- **Tests:** `modules/payments/test/disputes.test.ts`, `stripe-client.test.ts`; `packages/app/test/checkout.test.ts`; `packages/email/test/student-emails.test.ts`; e2e: `orders.spec.ts`, `coupons.spec.ts`, `products-purchase.spec.ts`. Manual: TC-3-BETA-05 … 07.
- **Deviations:** none.
- **Follow-ups:** after merging run `pnpm db:migrate`, restart the app and the worker, and add `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed` to the Stripe webhooks.

## 2026-12-31 — Own Stripe test keys, and the first run on Stripe itself

- **Item:** the run of `pnpm test:stripe` before the private beta (ADR 0045), and what it showed, approved by the developer (ADR 0051).
- **Change:** `fix/3-stripe-test-keys`.
- **Built:** with a platform's own test keys, an account Stripe has not activated (every sandbox) sells; the panel says "Połączono · tryb testowy". The refund email's job locks the order before its refunds: the run showed a deadlock with Stripe's events, which the job's retry had hidden.
- **Tests:** `modules/payments/test/accounts.test.ts`. `apps/web/e2e-stripe/purchase.spec.ts` waits for Stripe's form to stop growing before it pays, and stops the Stripe CLI's own process. Manual: TC-3-PAY-03, TC-3-BETA-01.
- **Deviations:** the panel's test mode is covered by `pnpm test:stripe` only: the ordinary e2e installation is a Connect platform, where the form for own keys does not open.
- **Follow-ups:** disputes on Stripe itself (TC-3-BETA-05), Connect (TC-3-BETA-02), BLIK and Przelewy24 (TC-3-BETA-03) by hand.

## 2026-12-31 — Disputes on Stripe itself

- **Item:** a follow-up of the run of `pnpm test:stripe` before the private beta, approved by the developer. No new decision: it checks ADR 0048 on Stripe.
- **Change:** `test/3-stripe-disputes`.
- **Built:** two more tests in `apps/web/e2e-stripe/purchase.spec.ts`. A payment with Stripe's disputed test card shows the message, cannot be refunded and keeps the access; then the test sends the evidence that loses or wins. A lost dispute closes the access and lowers the revenue by the amount; a won one changes neither.
- **Tests:** `pnpm test:stripe`. The application did not need a change. Manual: TC-3-BETA-05 (English, screen reader, Stripe's dashboard).
- **Deviations:** none.
- **Follow-ups:** Connect (TC-3-BETA-02), BLIK and Przelewy24 (TC-3-BETA-03) by hand.
