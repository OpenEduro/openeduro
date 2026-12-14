# 0034 — Coupons and cart offers

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

PLAN 3 asks for coupons and the "Dodaj do koszyka teraz" offers under the checkout summary (at most 2, added to the same payment), and its "Done when" for buying a course with a coupon and an added offer. The cart is priced by the server and paid through the creator's own Stripe account (ADR 0030, 0032); documents follow the order's amounts (ADR 0033).

## Decision

**Coupons** (new module `@openeduro/coupons`, developer's decisions):

- A coupon has a code (unique per platform, case-insensitive), a percent (1–100) or an amount in its currency, and applies to everything, all courses, all products, or chosen courses and products. Chosen items must exist when the coupon is saved.
- It is for everyone or for a list of up to 100 emails, checked when the buyer presses "Dalej" (never in the cart summary, so the summary tells nobody who is on a list).
- Limits: total uses, uses per person (1–10, by account or email), a minimum cart value, and an optional start and end. "Zakończ teraz" ends a coupon; coupons are not edited.
- A use counts when its order is paid, or while it is pending and younger than 24 hours; uses are counted under a lock per coupon. A full refund returns the use; a partial refund or a given-up installment plan keeps it.
- A 100% coupon without limits is allowed, with a warning in the panel.

**Discounts and payments:**

- The app prices the cart, applies the coupon and passes each line's discount to payments. A percent is taken once from the items it applies to; an amount is capped at their total; the discount is split over the items by largest remainder (exact sums, no negative line), before installments are split.
- Payments stores each item's discount and the coupon code on the order; Stripe gets the lowered lines (no Stripe coupons). Order items hold what was paid, so invoices, the sales record and the CSV show the discounted amounts.
- A cart discounted to 0 is an order paid without Stripe: it goes straight to ThankYou, opens access through the usual `order-paid`, gets no invoice and cannot be refunded.

**Offers:** a course or product carries up to 2 offers, each another course or product at a lower price in the same currency. The cart shows them only with their main item, at most 2 per cart, priced by the server; a taken offer replaces the same item at full price, and a coupon applies on top. Funnels (Phase 4b) come later.

**Abuse:** checking a code in the cart and starting a checkout are rate-limited per client (and per email at the start). A code refused because the buyer is not on its list or has used it shows one neutral message, so nobody learns who is on a list (developer's decision).

## Alternatives considered

- **Stripe coupons and promotion codes:** they live in each creator's Stripe account, cannot express "per email list" or our offers, and the order would not know its discount.
- **Discount as a separate negative line:** simpler on the order, but documents and refunds would have to spread it back over the items.
- **Counting a use only when paid:** simpler, but a limited coupon could be used by many open checkouts at once.

## Consequences

- An unpaid checkout holds a coupon use for up to 24 hours.
- Other distinct refusals ("used up", "not active") still tell whether a code exists; rate limits mitigate guessing. The limits are kept in each process's memory.
- Email aliases (dots, `+`) are not merged for per-person limits.
- A Stripe session created before a refused coupon rolls back its order expires unused.
