# Bookings (PLAN Phase 5, ADR 0058, 0059)

Automated counterpart: `apps/web/e2e/bookings.spec.ts`, `modules/booking/test` and `packages/app/test/booking.test.ts`. Mockups: `Bookings`, `Availability`, `BookingPage`, `StudentBookings`, `EmailBooking`.

**Preconditions for all cases:** `pnpm db:migrate`, `pnpm dev` with the worker, the demo platform with Stripe linked in test mode, weekly hours on every day, one free meeting type and one for 350 zł.

## TC-5-BOOK-01 — Look and copy of the creator's screens

**Mockup:** `Bookings`, `Availability`. Differs on purpose: an empty week can be saved; the calendar is connected on "Integracje", not here.

1. Open "Rezerwacje" before anyone booked. → "Brak rezerwacji" with the way to the availability, or to the link once a type exists.
2. Open "Dostępność i typy spotkań" on a computer and on a phone. → Hours on the left and types on the right; on a phone one under the other, with nothing cut off.
3. Give Monday two ranges and add days off for next week. Save. → "Zapisano dostępność."; the booking page shows both ranges and none of the days off.
4. Open "+ Nowy typ". → The fields of the mockup; under the question "Nie pytaj o zdrowie". Places without a connected service cannot be chosen and say where to connect them.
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

## TC-5-BOOK-08 — Google with a real account

**Mockup:** `SettingsIntegrations`, `Availability`. Needs a Google app made with `docs/integrations/google-zoom.md` (this also checks the guide).

1. Open "Integracje" without the two variables, then with them. → First "Ta instalacja nie ma jeszcze aplikacji Google", then "Połącz z Google".
2. Press it and refuse on Google's screen; then again with one permission unticked; then with all. → Twice a message that says what is missing; then "Połączono" with your address.
3. Add a busy event for tomorrow at 12:00 in Google Calendar, wait a minute and open the booking page. → 12:00 is not offered; an all-day event marked "free" closes nothing.
4. Create a type with Google Meet and book it as a client. → The email has a Meet link; the event is in your calendar with the client's name; Google sends the client nothing.
5. Open the link as the client, signed out of Google. → You can let them in from your account.
6. Move the meeting, then cancel it. → The event moves with the same link, then is gone.
7. Remove the app at myaccount.google.com → Security, then book again. → The booking goes through with "Link do spotkania wyślemy w osobnym e-mailu"; the panel shows "Brak linku" and "Nie działa".
8. Press "Połącz ponownie". → The client gets "Link do spotkania", and the meeting is in the calendar.

## TC-5-BOOK-09 — Zoom with a real account

Needs a Server-to-Server OAuth app made with the same guide. Note the account's plan in the result: the guide does not know yet whether a free one is enough.

1. Paste the keys with one character missing, then the right ones of an app that is not active, then of an active one without one scope. → Three refusals in the dialog that say what to check; what you typed stays.
2. Add what is missing and connect. → "Połączono".
3. Create a type with Zoom, book it, move it and cancel it. → The meeting appears in Zoom with its name and time, moves with the same link, and disappears.
4. Open the link as the client without an account. → The waiting room or the meeting opens.

## TC-5-BOOK-10 — The screens of Google and Zoom

1. Open "Integracje" on a computer and on a phone, in light and dark mode, in Polish and English. → Nothing is cut off; a long address wraps.
2. Connect Zoom and disconnect it with the keyboard only. → The focus is always visible and returns to what opened the dialog, or to the service's name once it is disconnected.
3. Send the Zoom form empty with a screen reader on. → Each error is read with its field, and the secret is not read aloud.
