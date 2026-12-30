# 0041 — Storefront, product pages and the student's account

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 3 "Student and public screens": mockups `Storefront`, `Checkout`, `ThankYou`, `StudentPurchases`, `StudentAccount` and `NotFound`. A platform had no public list of what it sells, and a student could not see their purchases, pay an overdue installment outside an email (ADR 0039), or change or delete their account. The mockups link a catalogue card to `SalesPage`, which comes in Phase 4.

## Decision

The developer approved D1–D7 on 2026-12-30.

**Catalogue and product pages (D1).**

- `/courses` lists what the cart sells now: published public courses and products on sale, by type, newest first. `/courses/<address>` and `/products/<address>` show one item from its own data (cover, long description, program or contents, price, installments) with a "buy" link into the cart (ADR 0032).
- A hidden course has a page but is not listed and is `noindex`. Drafts, private courses and anything not on sale are not found. File names and lesson contents are never shown; a lesson marked as a free preview is only labelled.
- `products` joins the reserved first segments of page addresses (ADR 0027). A migration moves pages that had one to `/products-<id part>`, because the app's route would hide them.
- Pages built in the builder stay as they are. Phase 4 ties a `SalesPage` to a course.

**The platform's root (D2).** A published page at `/` wins. Without one, `/` redirects to the catalogue when it sells anything, else to the student area as before.

**Header (D3).** The logo and the platform's name. The catalogue opens with the creator's photo, headline and tagline from `SettingsBrand` (Phase 4), each optional; without them it has its usual title. The photo is a public image (ADR 0027), so a removed one can stay in browsers' caches for a year; the number of students is left out.

**Search engines.** Title, description, canonical address, Open Graph with the cover, JSON-LD (`Course` or `Product` with its offer, `ItemList` for the catalogue) and the sitemap. The description is the item's short one, else the start of the long one.

**Purchases (D4).** `/learn/purchases` shows the student's own orders without abandoned checkouts, their issued documents, and installment plans. "Pay the installment" asks Stripe for the open invoice at the click and goes to its page, so no payment link is stored or rendered. A student cannot cancel a plan: it is a price paid in parts. A document links to its page only when the invoicing service has one (Fakturownia).

**Account.** `/learn/account` uses Better Auth's endpoints for the name, email, language and password. A student without a password sets one with `setPassword`; one with a password must give the current one. Emails about a changed address carry the platform's brand (ADR 0036). People of the team are sent to the panel's account screen.

**A copy of the data.** A JSON file with what the platform keeps about the student: account, orders, accesses, progress, comments. The creator's private note and tags are not in it: the creator answers requests about them.

**Deleting the account (D5).**

- The student types the word shown, then opens a link sent to their email (one hour, single use, stored hashed) and confirms on that page, signed in as the same person. Opening the link alone deletes nothing, so a mail scanner cannot.
- Deleted: enrolments with progress, activity, product accesses, free claims, comments, the creator's tags and note, import rows, and the membership. The account itself goes only when the person belongs to no other platform.
- Kept: orders and invoicing documents with the buyer's data, for accounting, and coupon uses, which count against the coupon's limits.
- The modules' rows and the account are deleted as in a platform's deletion (ADR 0015): the account last, inside the tenant's transaction, so a failure rolls the rows back.

**Unpaid installments (D6).** With a running plan the deletion is refused with an explanation, both when it is asked for and when it is confirmed. The plan ends when it is paid or the creator cancels it.

**Later (D7).** Links to the creator's terms and privacy policy and the marketing consent are the next PLAN items (done in ADR 0042). The email notification switches of the mockup wait for the emails they would control.

## Consequences

- A lawyer should check D6 against the right to erasure, and how long orders keep the buyer's data. Nothing deletes old orders yet.
- An unpaid checkout still open at Stripe when the account is deleted can be paid afterwards: the order is recorded, and the creator refunds it.
- The catalogue is read in memory like the panel's list (ADR 0035): fine for hundreds of items.
