# 0032 — Products, one cart and one creator panel

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

PLAN 3 "Products module" adds what creators sell besides courses: ebooks and files, bundles, subscriptions and consultation packages, and lead magnets at price 0. ADR 0030 sold one course per checkout and let payments read course prices from the courses module. While planning, we found that:

- consultation packages need the booking module (Phase 5);
- the mockups give subscriptions nothing to grant before the community module (Phase 6);
- lead magnets rely on the mailing integration (Phase 4b);
- Stripe cannot charge 0, and the files module took neither EPUB nor files above 100 MB.

The developer decided D1–D9 below.

## Decision

**What is sold now (D1).**

- `file`: PDF, EPUB, ZIP or MP3 files, up to 20 per product.
- `bundle`: 2–20 courses and file products, sold together.
- Free products, at price 0, with a lead-magnet flag.
- Subscriptions come with the community module (Phase 6). Their lifecycle (D9: monthly or yearly, a trial, access while active or past due, cancellation at the end of the period) is recorded here for then. Consultation packages come with the booking module (Phase 5).

**Modules (D2, D3).**

- The new `@openeduro/products` module has the tables `product`, `product_file`, `product_bundle_item`, `product_access` and `product_free_claim`, all with RLS.
- A product has a kind fixed at creation, a title, an address, a description and a price. It has a status (`draft`, `active` or `retired`), an optional sale window, a lead-magnet flag and a double opt-in setting.
- A file product needs a ready file, and a bundle needs two items, before either can be active.
- Products depend on courses and files, never the other way round.
- Payments no longer know courses. They sell `SaleItem`s that the caller gives them (`kind`, `refId`, `title`, `amount`, `currency`, `installments`) and keep each item's place in the cart.
- `@openeduro/app` composes:
  - the catalog (`saleItems`): each item at its module's price now;
  - the creator panel's list (`catalogList`);
  - access after a purchase: a course opens through enrolments, a product through `product_access`, and a bundle opens its courses through enrolments and its file products through its own access.
- A course stays open while any order of the buyer pays for it, bought on its own or in a bundle (`paidAtFor`, `bundlesContaining`).
- Every product access is emailed with a sign-in link.

**One creator panel (D4).** "Produkty" lists courses and products together, with type filters and sorting by name, type, price, sales, status and date. The sidebar's "Kursy" goes, and `/admin/courses` redirects to the panel; the course screens stay where they are. The list merges both modules in memory, which suits hundreds of items per platform; a database view would come only if platforms grow much larger.

**One cart (D5).**

- The cart lives in the browser's `localStorage` on the platform's address and holds kinds and ids only. Prices, titles and availability always come from the server, also when the payment starts, so a changed price shows before paying.
- A cart has one currency.
- "Kup" links add an item by its address: `/checkout?add=course:<address>` or `?add=product:<address>`.
- The checkout of ADR 0030 (`/checkout/<course>`) redirects into the cart.
- A cart pays in installments only when every item has them, in the smallest count among them (D8).

**Files (D6).** The files module has a purpose `product`: PDF, EPUB, ZIP and MP3, up to 2 GB, uploaded in parts. Downloads happen only with access, through a signed link made on each click, valid for 15 minutes.

**Free products (D7).**

- A cart whose total is 0 needs no payment. The buyer gives an email and a name.
- A product with double opt-in (the default) emails a link. Its page confirms with a button, because mail scanners open links. A product without double opt-in opens at once, and its access email brings the sign-in link.
- Claims are limited to 3 an hour per email and product and 10 an hour per email (products module), and to 10 an hour per client address (the last `X-Forwarded-For` hop, per web process). One email holds the links of the whole cart.
- Only the token's hash is stored, valid for 24 hours.
- The MailerLite tag comes with the mailing integration (Phase 4b), and the `LeadMagnet` page with Phase 4.

**Amounts (D8).** The app sets no minimum and no maximum for prices, of courses or products. The payment provider has its own limits, and Stripe's refusal is shown at checkout. Only the integer column's ceiling remains (21,474,836.47). Products may be paid in 2–12 installments, like courses.

## Alternatives considered

- **Payments reading products and courses themselves:** payments would depend on every module that sells something.
- **A cart on the server:** a table and a cookie for anonymous visitors. A cart of ids in the browser can never set a price either.
- **Separate lists of courses and products:** what the mockups show; the developer wanted one panel.
- **A free claim confirmed by opening the link:** mail scanners would confirm claims nobody asked for.
- **Subscriptions now, granting chosen courses and files:** the developer chose to wait for the community module.

## Consequences

- Payments' API changed: `startCheckout`, `purchasedItems`, `salesCounts` and `paidAtFor` replace the course-only functions of ADR 0030. A migration adds each order item's position.
- The path segments `checkout` and `thank-you` stay reserved. Product files are never public.
- Accepted after review:
  - a bundle's access follows its items as they are now (the creator's choice), not as they were when it was bought;
  - a free or manually given bundle opens its file products; its courses open on a purchase only, until the grant screens (ProductBuyers, StudentDetail) come;
  - turning a product's confirmation off lets anyone claim it for any email (the creator's choice); the claims' limits (per email and product, per email across products, per client) bound it;
  - a free claim of several products is not atomic, and a confirmation link is used up before its access is given;
  - the panel's list reads every course and product into memory, and sorts prices in different currencies by their amounts.
- Follow-ups:
  - expired free claims (which hold an email and a name) are not deleted yet;
  - the ProductBuyers screen comes with the creator screens, with its "send an email" choice;
  - coupons and cart offers;
  - storefront and product pages;
  - the mailing integration's tags.
- The platform's data export (ADR 0015) now holds the products and the orders.
