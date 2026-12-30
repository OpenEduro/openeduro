# 0039 — Installment plans in the panel and overdue installments

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

PLAN 3 "Creator screens" ends with `Subscriptions`, and ADR 0038 left the "Zaległości" tab of `Students` for it. The mockup shows recurring subscriptions, trials and an installment plan in one list, with a dialog to cancel.

What exists today:

- The only subscriptions are installment plans (ADR 0030 D5). Subscription products come with the community module in Phase 6 (ADR 0032).
- **A failed installment is not handled at all.** Access closes only when Stripe cancels the plan, and whether it ever does is a setting of the creator's own Stripe account: it may also leave the plan overdue for good, and the student keeps access without paying.
- Stripe does not, by default, keep a card used on its invoice page for the next installments: `payment_settings.save_default_payment_method` is `off`.

## Decision

The developer decided D1–D5.

**Scope (D1).** The screen lists installment plans only: no trials, no recurring products and no "Utwórz subskrypcję". They come with Phase 6.

**Name (D2).** The menu and the screen say "Raty" until then. The address stays `/admin/subscriptions`, so it survives Phase 6.

**Overdue installments (D3).**

- `invoice.payment_failed` marks the order overdue from the first failure (`overdue_since`). The invoice is read from Stripe again, as with every event: one paid meanwhile changes nothing.
- Access stays open for 14 days, then it is suspended. The order gives no access while `overdue_since` is more than 14 days ago; this is worked out from the date, never stored as a second state.
- Paying clears it and opens access again. When a later installment is already due too, the order stays overdue from that installment's date.
- An installment the creator marks as paid outside Stripe counts as paid. One voided in Stripe's dashboard is no longer overdue, but does not count as paid; it needs the event `invoice.voided`.
- Another order of the student that pays for the same item keeps it open, as with refunds.
- When a plan that Stripe cancelled is then paid to the end through the invoice, the order is paid again and its access returns.
- Stripe's own retry settings still apply. If the creator's account cancels a plan sooner than 14 days, the plan ends then, as before.

**Cancelling (D4).** "Anuluj raty" stops the charges in Stripe at once and ends the order as `canceled`.

- "Odbierz dostęp" is ticked by default. Unticked, the student keeps what the order opened.
- No money goes back. A refund is made in the order, as ever, and stays possible after cancelling.
- The mockup's "Z końcem okresu / Natychmiast z proporcjonalnym zwrotem" is for recurring access and has no meaning for installments.

**Emails to the student (D5),** in the creator's brand (ADR 0036), each once for an overdue period:

- at the first failed attempt, with the amount, a link to pay on Stripe's invoice page, and the day access will be suspended;
- 3 days before access is suspended, if it is still unpaid;
- when the creator cancels the plan, as the mockup's dialog says.

At the first failure the plan is also set to keep the card that pays (`save_default_payment_method: on_subscription`), so a new card used through the link serves the later installments.

**The list** (Sprzedaż › Raty), for owners and admins only, like orders:

- the header gives the monthly amount of the running plans, for each currency, and their number;
- tabs Wszystkie, Aktywne, Zaległe, Anulowane; search by buyer, email, title or order number; 20 a page;
- each row links to its order and shows the student, the items, the monthly amount, "rata 2/3", the next installment's date and the status.

The next date is worked out from the first payment, on the same day of the month as Stripe charges it (the last day of a shorter month).

**Students:** the tab "Zaległości" lists students with an overdue order.

**How it runs.** Payments emit `payments.installment-overdue` when an order becomes overdue, and `payments.access-changed` when access has to be read again. The deadline and the reminder are the same two events queued with a delay (`startAfter`). Their jobs read the order again, so one queued for an installment paid meanwhile does nothing.

## Alternatives considered

- **Leaving it all to Stripe's settings:** no code, but every creator would have to find and set them, and their default is not ours to know.
- **Stripe's own emails about failed payments:** off unless the creator turns them on, not in the creator's brand, and silent about access.
- **Stripe's customer portal for changing the card:** needs a configuration in each creator's account, and does not pay the overdue invoice.
- **A daily job that looks for overdue orders:** it would have to run through every platform; a delayed event belongs to one order.

## Consequences

- New columns on `payment_order`, and new job queues. After merging: `pnpm db:migrate` and a worker restart.
- **Webhooks need a new event, `invoice.payment_failed`**: in the installation's Connect webhook, and by hand in the webhook of every platform with its own keys. Without it a failed installment stays unnoticed, as today.
- Installments already overdue when this ships are noticed at Stripe's next failed attempt.
- Stripe's invoice link expires, so it is read from Stripe each time an email is sent.
