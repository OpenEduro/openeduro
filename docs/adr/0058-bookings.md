# 0058 — Bookings

- Status: Accepted
- Date: 2027-01-01
- Amends: 0027 (reserved page addresses), 0032 (a new kind of product)

## Context

The last item of Phase 5 lets a client book and pay for a 1:1 meeting. The mockups are `Bookings`, `Availability`, `BookingPage`, `StudentBookings` and `EmailBooking`.

## Decision

The developer approved D1–D11 on 2027-01-01.

**Types and hours (D1).** A platform has many meeting types: a name, 30, 45, 60 or 90 minutes, a price (0 is free), a break after, a notice, a deadline for free changes, a place and one question. It has one calendar: weekly hours with several ranges a day, and days off, shared by all types. Times start every 30 minutes, up to 60 days ahead, and are shown in the visitor's time zone.

**Paid meetings (D2).** A meeting is an order of its own, apart from the cart. Coupons and invoices work, installments do not. The time is held for 15 minutes; then our own job gives up the order and closes Stripe's checkout, whose own shortest life is 30 minutes. A payment already on its way keeps the time until its result is known. An exclusion constraint in the database guards against double booking.

**Free meetings (D3).** Somebody signed in has the meeting at once. Anybody else confirms it with a link in an email within 30 minutes. Booking creates the student's account.

**Packages (D4).** A new kind of product, `meetings`: 1 to 20 meetings of one type, without an expiry. It goes in the cart, in installments, offers and bundles. A full refund takes the unused meetings and cancels the future ones.

**Changes (D5).** Until the deadline the client moves the meeting, or cancels it with an automatic refund or the meeting back in the package. Later they can only cancel, and nothing comes back. The creator can always do both, and their cancellation always gives back.

**Emails (D6).** The client gets a confirmation with an `.ics` file, changes, cancellations and a reminder 24 hours before. The people who run the platform get new, changed and cancelled meetings.

**Places (D7, D8).** On site, or behind the creator's own fixed link. Google Meet and Zoom, with the busy times of Google Calendar, come in the second pull request.

**Data (D9).** No notes from meetings are kept. The client's answer is deleted 30 days after the meeting, and the form says not to write about health. Meetings are in the platform's export and in the student's copy. Deleting the account cancels future meetings and removes the person's data from the past ones.

**Screens (D10).** The creator has "Rezerwacje", "Dostępność i typy spotkań", a section at the student and "Spotkania dziś" on the dashboard. The client has the public `/booking`, a section in the catalogue, "Spotkania" in the student area and the next meeting on its home.

**Left out.** Group meetings, several hosts, Outlook, and a funnel step; a button in a page or a funnel leads to `/booking` as a plain link.

## Alternatives considered

- **Meetings in the cart.** One checkout for everything, but the cart is kept in the browser for days and a held time lasts minutes.
- **Stripe's own expiry as the end of the hold.** Less code, but a time would stay blocked for 30 minutes and longer when the webhook is late.
- **Checking free times in code only.** Two visitors could pass the check at the same moment; the constraint decides in the database.

## Consequences

- `/booking` is a reserved address: a creator's page already there is no longer shown and needs another one.
- A meeting keeps its type's price, length and terms from when it was booked. Only a new link or address reaches the meetings already booked, and their clients are told.
- One person holds at most 3 times and has at most 3 upcoming free meetings, so one visitor cannot fill the calendar. A visitor with many email addresses still can, for 30 minutes at a time; a limit for a whole platform would let the same visitor close the calendar for everybody.
- Somebody who books by email learns about the limit of free meetings only from the emailed link. An earlier refusal would tell a stranger that the address belongs to a client.
- Giving money back and closing a held payment are tried again for about 17 hours when Stripe does not answer. Until Stripe answers, the time stays taken.
- The constraint needs the extension `btree_gist`. It comes with PostgreSQL, and the migration adds it as the owner of the database.
- A payment that arrives after its time went to somebody else is refunded by itself, and the client is told.
- The week may be left without any open hours; then nobody can book.
- A refund made in Stripe's dashboard cancels the meeting too, if it covers the whole order.
- A paid meeting asks for the consent to hold it within the 14 days for withdrawal. A package bought in the cart uses the cart's consent, which is worded for digital content. Both texts should be checked by a lawyer.
