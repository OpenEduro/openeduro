# Bookings (PLAN Phase 5, ADR 0058)

Automated counterpart: `apps/web/e2e/bookings.spec.ts`, `modules/booking/test` and `packages/app/test/booking.test.ts`. Mockups: `Bookings`, `Availability`, `BookingPage`, `StudentBookings`, `EmailBooking`.

**Preconditions for all cases:** `pnpm db:migrate`, `pnpm dev` with the worker, the demo platform with Stripe linked in test mode, weekly hours on every day, one free meeting type and one for 350 zł.

## TC-5-BOOK-01 — Look and copy of the creator's screens

**Mockup:** `Bookings`, `Availability`. Differs on purpose: an empty week can be saved; Google Calendar and Zoom are not there yet.

1. Open "Rezerwacje" before anyone booked. → "Brak rezerwacji" with the way to the availability, or to the link once a type exists.
2. Open "Dostępność i typy spotkań" on a computer and on a phone. → Hours on the left and types on the right; on a phone one under the other, with nothing cut off.
3. Give Monday two ranges and add days off for next week. Save. → "Zapisano dostępność."; the booking page shows both ranges and none of the days off.
4. Open "+ Nowy typ". → The fields of the mockup; under the question "Nie pytaj o zdrowie".
5. Compare with the mockups in light and dark mode, then switch the panel to English. → No Polish text left except what you typed.

## TC-5-BOOK-02 — The booking page

**Mockup:** `BookingPage`

1. Open `/booking` on the platform's address on a computer and on a phone. → The creator's colours; type, time and details; on a phone the calendar and the hours fit the width.
2. Change the time zone to New York. → The hours move by the difference, some to another day.
3. Use the keyboard only: choose a type, a day and an hour, fill in the form and send it. → The focus is always visible; the arrows move between the hours.
4. Send the form empty with a screen reader on. → Each error is read with its field, and the first one has the focus.
5. Share the address of one type in a messenger. → The preview has the meeting's name and the platform's.

## TC-5-BOOK-03 — Paying on Stripe

Needs Stripe's test keys.

1. Book the paid type and wait 15 minutes on the payment page without paying. → Within a minute the time is free again in another browser, and the order is canceled in "Zamówienia"; paying is no longer possible.
2. Book again, with a coupon for 10%, and pay by card `4242 4242 4242 4242`. → "Dziękujemy"; the amount is lower by 10%; the order holds the meeting.
3. Book again and pay with BLIK, confirming it late. → While the payment is under way, nobody else can take the time.
4. Cancel a paid meeting as the client before the deadline. → Stripe shows a full refund, and the order is "Zwrócone".
5. With an invoicing service connected, ask for an invoice. → The invoice names the meeting; a correction follows the refund.

## TC-5-BOOK-04 — Emails and the calendar file

**Mockup:** `EmailBooking`

1. Book as a visitor whose time zone is not the platform's. → The client's email has the client's time and zone, the creator's has the platform's.
2. Open the `.ics` of the confirmation in Google Calendar, Apple Calendar and Outlook. → The right time, the name, the link or address, and the way to the student area.
3. Move the meeting and open the new file. → The same event moves; there is no second one.
4. Cancel it. → The email says who cancelled, what comes back and the reason.
5. Book a meeting 25 hours ahead. → About an hour later the reminder comes, once.

## TC-5-BOOK-05 — The student's meetings

**Mockup:** `StudentBookings`

1. Open "Spotkania" with an upcoming, a past and a cancelled meeting, on a computer and on a phone. → As in the mockup; the four items of the phone's bottom menu fit.
2. Open "Zmień" after the deadline for changes. → Moving is not offered, and the dialog says that nothing comes back.
3. Open the student's home. → The next meeting, and the packages with meetings left.
4. Switch off every meeting type and open the area as a student without meetings. → "Spotkania" is not in the menu.

## TC-5-BOOK-06 — A package of meetings

1. Create the product "Spotkania 1:1" with 3 meetings for 900 zł and sell it in 3 installments. → The product page says "3 × …"; the buyer has 3 meetings to use after the first payment.
2. Book one, then refund the whole order. → The future meeting is cancelled and the package is gone.
3. Put the product in a bundle with a course and buy the bundle. → The course opens and the meetings are there.
4. Switch the meeting type off. → Whoever has the package can still book; nobody else sees the type.

## TC-5-BOOK-07 — Personal data

1. Download the student's copy of their data and the platform's export. → Both have the meetings, the answer and the packages.
2. Delete the student's account. → The future meeting is cancelled and the creator is told; the past one stays without a name, an email and an answer.
