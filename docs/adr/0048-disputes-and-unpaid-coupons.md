# 0048 — Disputed payments, coupon uses nobody pays for, and names in unconfirmed emails

- **Status:** Accepted (developer's decisions D1–D3, 2026-12-31). Adds to [ADR 0030](0030-payments-stripe-connect.md) and [ADR 0037](0037-orders-and-refunds.md); changes one point of [ADR 0034](0034-coupons-and-cart-offers.md): when a pending coupon use is given back.
- **Date:** 2026-12-31

## Context

Three things left open before the private beta:

- A payment disputed at the buyer's bank (chargeback) changed nothing here: the buyer kept the access after the bank gave the money back.
- An order nobody paid held its coupon use for 24 hours (ADR 0034, D4). The checkout takes any email, so an unpaid order in someone's name kept a once-per-person code from them for a day.
- The email that asks to confirm a free product greeted with the name typed in the form, before anyone proved the address is theirs.

## Decision

**Disputes follow Stripe.** The events `charge.dispute.created`, `.updated` and `.closed` make the module read the payment's disputes from Stripe, under the order's lock, as with refunds (ADR 0045). A payment keeps them (`disputes`) with how much was lost (`dispute_lost`). A dispute is in one of four states: `inquiry` (the bank only asks), `open`, `lost`, `closed` (won, or ended without a loss). A lost dispute under appeal stays `lost`; a status this version does not know counts as `open`. Stripe does not document whether a `prevented` dispute takes the money, so its own balance transactions decide: `lost` when they do, `closed` otherwise. A dispute that arrives before its payment is recorded is read once the payment is.

- **Access closes when a dispute is lost, not when it is opened (D1).** The order gets `dispute_lost_at` and gives no access; another paid order with the same item still does. An unfinished installment plan stops. If the dispute is won after all, the access opens again; a stopped plan does not start again.
- **Money.** A lost amount is taken off the revenue and what a buyer spent. What a dispute took, open or lost, cannot be refunded here, as Stripe refuses it; during an inquiry a refund is still possible. Refunding everything a dispute leaves closes the access and stops the plan, like a refund of everything.
- **The order's page** says what to do for an inquiry, an open and a lost dispute, and its history keeps each. Disputes are answered in Stripe's dashboard.
- **No automatic correction of the invoice (D2).** Whether a lost dispute needs one is the accountant's decision; the page says so. The order's status and refunded amount stay, so invoicing, the coupon's use and the refund email do nothing.

**A new order takes the place of the unpaid one.** Starting a checkout with a code gives up the same person's earlier unpaid orders with that code: Stripe expires the session, the order is expired and the use is given back. The per-person limit still holds, because the earlier session can no longer be paid. A payment on its way (e.g. Przelewy24) keeps its use. The session is expired last, once nothing can refuse the new order, because Stripe does not roll back with the database; if it was paid in that moment, the new order is refused instead.

**No typed name before the address is proved.** The email that confirms a free product, from the cart or a page's form, greets without a name. The name reaches the account once the link is confirmed, as before.

**A refused code may still tell that an email used it (D3).** Accepted: the refusal comes only after the whole form, the tries are limited per client and per email, and the message gives no reason. Hiding it would need signing in before buying with a code.

## Alternatives considered

- **Closing access when a dispute is opened.** Rejected: a dispute may take months and may be a mistake; the buyer would lose what they paid for before the bank decides.
- **Not counting unpaid uses per person.** Rejected: one person could start several orders with the code and pay all of them.

## Consequences

- Migration `Disputes`, and three more events in the Stripe webhooks. Without them disputes are not seen.
- Someone who knows a code and an email can end that person's unpaid checkout. They start again; before, they waited a day.
- A coupon with a total limit still counts unpaid orders for 24 hours, whoever started them (ADR 0034).
- An installment plan stopped by a lost dispute that is won after all gives the access back for what was paid, though the rest is never charged.
- The access closes for the whole order, also when only part of a payment was disputed.
