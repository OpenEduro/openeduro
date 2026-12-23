# 0037 — Orders, order detail and refunds

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

PLAN 3 "Creator screens" includes `Orders` and `OrderDetail`, with the refund dialog (mockups `Orders`, `OrderDetail`). The mockups show:

- a list with tabs (Wszystkie, Opłacone, Oczekujące, Nieudane, Zwrócone), a search, a CSV export and the last 30 days' revenue;
- columns for the number, buyer, item, amount, payment method, status and date;
- a detail page with the buyer, the items, the amount, the method, the Stripe payment, the invoice, the status and a history;
- a refund dialog with an amount (partial refunds allowed), a reason, a description for "Inny", a checkbox "Odbierz dostęp do kursu po zwrocie", and a confirmation.

What exists today (ADR 0030, 0033, 0036):

- `refundOrder` refunds a whole order. The order follows Stripe's `charge.refunded`, so refunds made in Stripe's dashboard count too. Access closes when no paying order holds the item.
- Orders do not store the payment method.
- `checkout.session.expired` and `checkout.session.async_payment_failed` are not handled, so abandoned and failed checkouts stay `pending` (phase 3 follow-ups).
- Invoicing lists documents in "Płatności i faktury" until these screens arrive.

## Decision

**Orders list** (`/admin/orders`, Sprzedaż › Zamówienia):

- Tabs:
  - Wszystkie: every order except abandoned checkouts;
  - Opłacone: `paid`;
  - Oczekujące: `pending`;
  - Nieudane: `failed` and `canceled`, an installment plan given up;
  - Zwrócone: `refunded` and `partially-refunded`.
- Search by order number, buyer name or email, and item title; 20 rows a page.
- A CSV export of the filtered list.
- The header shows the last 30 days' paid revenue less refunds, per currency, and "prowizja OpenEduro: 0 zł".
- The list follows the CLAUDE.md list rules (empty, loading, error and no-results states; full width) and turns into cards on phones, like the products list (ADR 0035).

**Order detail** (`/admin/orders/<id>`):

- **Details:**
  - the buyer (name and email);
  - the date;
  - the items with their prices after discounts, and the coupon;
  - the amount, with "w tym VAT" for a VAT payer, and the installments;
  - the payment method;
  - Stripe's payment id;
  - the status.
- **Documents:** the order's documents from invoicing, each with its status, a link to the document at the service ("Pobierz fakturę") and "Ponów" when it failed. The list in "Płatności i faktury" stays for all documents and failures, and its rows link to their order (developer's decision).
- **History** (developer's decision), built from data the modules already keep, with no new event log:
  - payments: placed, paid with the method, each installment, each refund (amount, reason, description, who), failed, expired, canceled;
  - invoicing: each document issued, emailed or failed;
  - access: course and product access opened and closed.

**Refunds** (developer's decisions):

- Partial and full. `refundOrder` takes:
  - an amount in minor units, from 1 to what is left to refund;
  - a reason: "Prośba kupującego" (`requested_by_customer`), "Podwójna płatność" (`duplicate`), "Podejrzenie oszustwa" (`fraudulent`) or "Inny", which sends no reason to Stripe and needs a description of 5–300 characters;
  - whether to close access.
- The amount is taken from the order's payments, newest first. A refund of everything left also stops an unfinished installment plan, as before.
- Each refund made in the panel is kept: amount, reason, description, whether access closes, who asked and when. A refund made in Stripe's dashboard is kept when Stripe reports it (`charge.refunded`), as the part no panel refund accounts for.
- **Access:**
  - A full refund always closes access, as before.
  - A partial refund closes it only when "Odbierz dostęp" is ticked; the checkbox is unticked by default, since a partial refund is usually a discount given afterwards.
  - Closing works through a flag on the order: payments stops counting the order as paying, and the purchase access job follows it.
- Only owners and admins may refund (`managedPlatform`, like the platform's settings).
- **Refund email** (developer's decision): our own email in the platform's brand (ADR 0036). It is sent once per refund, also for refunds made in Stripe's dashboard, from a retried job on `payments.order-refunded`. It gives:
  - the amount and the order number;
  - when the money comes back (card or BLIK, through the bank, usually within a few working days);
  - whether access closed;
  - when the order has an invoice, that the correction comes from the invoicing service.

**Payment method** (developer's decision): stored on the order when it is paid, from Stripe's payment: `card`, `blik`, `p24`, or another type kept as it is. It is shown as "Karta", "BLIK", "Przelewy24" or the type itself. Older orders show "—".

**Abandoned and failed checkouts** (developer's decision):

- `checkout.session.expired` moves a `pending` order to the new status `expired`. Expired orders are left out of the list's tabs, because nothing was paid.
- `checkout.session.async_payment_failed` moves it to `failed`.
- Neither emits an event: nothing was paid or opened.

## Alternatives considered

- **Full refunds only:** less code, but the mockup and creators expect partial refunds (discounts given afterwards, part of a bundle).
- **An order event log in payments:** fuller history (e.g. emails), but every module would have to write to it; the modules' own records already give the important steps.
- **Reusing `canceled` for abandoned checkouts:** `canceled` already means an installment plan that was given up after being paid. Mixing the two would put abandoned checkouts among failed payments.

## Consequences

- New columns on the order (payment method, access closed) and a new refunds table, with RLS and an isolation test.
- Partial refunds are corrected by the invoicing service for their amount (ADR 0033 corrections already follow each refund).
- Abandoned checkouts still leave the student accounts made when the checkout started (ADR 0030, accepted).
- Whether Stripe also emails its own refund receipt depends on each creator's Stripe email settings (full-dashboard accounts); our email is sent either way.

## Implementation notes

- **Refunds in the panel and Stripe's events.** A panel refund locks the order, keeps its `payment_refund` row unconfirmed and asks Stripe in the same transaction, so a refused refund leaves nothing behind. `charge.refunded` confirms the waiting panel refunds, oldest first, and keeps only the rest as a refund made in Stripe's dashboard; the history shows a panel refund as "czeka na potwierdzenie Stripe" until then. Each part of a refund asks Stripe with an idempotency key taken from the order's state, so a refund tried again after failing halfway refunds nothing twice.
- **Stopping an installment plan after a whole refund** (developer's decision). `refundOrder` still refunds first and then stops the plan (ADR 0030 D6). When stopping fails after Stripe refunded, the panel's refund rolls back while the money is gone, so the `charge.refunded` job also stops the plan once everything paid is refunded, in the panel or in Stripe's dashboard. It asks Stripe for the plan first, so a plan already stopped is left alone; the order ends `refunded` with `customer.subscription.deleted`, as before.
- **Where it lives.** `refundOrder`, `orderPayments`, `listOrders` and `revenueSince` are in `@openeduro/payments`. The history and the refund email are composed in `@openeduro/app` (`orderView`, the `refund-notice` module), which may read payments, invoicing, enrolments and products together; the modules stay independent.
- **Who sees orders.** Orders hold the buyers' names and emails, so the list, the detail and the CSV are for owners and admins only, like the coupons; members get "not found". The ADR only named who may refund.
- **The amount field** takes what is left as its default, and "Zwrot całości zamyka dostęp…" shows for the whole amount instead of the checkbox.
