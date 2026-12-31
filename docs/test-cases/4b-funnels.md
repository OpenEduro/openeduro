# Funnel list and canvas editor (PLAN Phase 4b, ADR 0050)

Automated counterpart: `apps/web/e2e/funnels.spec.ts`. Mockups: `FunnelsList`, `Funnel`.

## TC-4B-FUN-01 — Look of the list and the editor

**Preconditions:** you own a platform with a free product, a paid course and its published sales page.

1. Open Lejki without any funnel. → "Utwórz pierwszy lejek" with a button.
2. Create a funnel from "Darmowy materiał → kurs". → The editor fills the screen: X, name and save state on the left; undo, "Zapisz" and "Opublikuj" on the right; steps run from top to bottom with "+" between them, and the condition has a "Tak" and a "Nie" branch.
3. Select each step. → Its settings open on the right, and the step on the canvas says what you set.
4. Compare with the mockup in light and dark mode. → Same layout, without statistics and A/B tests.
5. Switch the panel to English. → No Polish text left, except what you typed.

## TC-4B-FUN-02 — Dragging and zooming

1. Drag a step slowly over the canvas. → The "+" where it can go turn blue, and the nearest one grows. Drop it there: it stays and the rest moves up. Drop it on an empty place: it goes back.
2. Drag a condition with steps on both branches above another step. → It moves with both branches, and that step follows at the end of "Tak".
3. Scroll with the wheel or two fingers, pinch or Ctrl/Cmd + wheel, and press "Dopasuj do ekranu". → The canvas scrolls and zooms smoothly, also with about 100 steps.
4. Press Ctrl/Cmd + Z several times, then Ctrl/Cmd + Shift + Z. → Changes go back and return. A word typed in a field goes back at once.

## TC-4B-FUN-03 — Keyboard and screen reader

1. With Tab only, go from X to the first step, open its settings, change them and close them. → The focus is always visible, a step outside the view is brought into it, and closing returns to the step.
2. Move a step with "Przenieś". → The screen reader says to choose a "+"; each "+" is named with the step before it and its branch. Escape cancels.
3. Publish an unfinished funnel. → The number of places to fix is read, the focus is on the first field, and its error is read with it.

## TC-4B-FUN-04 — A phone

1. Open the editor on a phone. → One finger scrolls the canvas, also when it starts on a step; two fingers zoom.
2. Select a step and change it. → The settings take the lower half and scroll on their own.
3. Move the step with "Przenieś". → It works as on a computer.

## TC-4B-FUN-05 — People inside

**Preconditions:** a published funnel that starts with the free product and waits a day.

1. As a student, claim the product. → Within a minute the list shows 1 person inside.
2. Change the funnel and publish it. → The message says that people inside finish the previous version.
3. Pause it, then claim the product as another student. → The number does not grow.
4. Delete the funnel. → The dialog says that 1 person is inside and goes no further.

## TC-4B-FUN-06 — A trial, a coupon and the next offer (ADR 0053)

**Preconditions:** three published courses with prices: A, B and C; a student with an account.

1. Create a funnel that starts with A (also for people added by hand): "Daj dostęp" to B for 7 days, "Daj kupon" of 20% for C for 3 days, "Strona, kurs lub produkt" with C. Publish it and add the student to A. → Within a minute the student's home shows B among their courses and the code with C and its end, in the platform's time.
2. Press "Użyj". → The cart holds C with the discount.
3. Open the same link signed in as another student and go to the payment. → The code is refused at its field, and the price goes back.
4. Buy C with the code. → The code is gone from the student's home; in Kupony › "Z lejków" it has 1 / 1 uses. The other tabs do not show it.
5. As the student, buy B during the trial. → The course stays open after the trial's end; a full refund closes it.

## TC-4B-FUN-07 — Waiting for progress

1. Create a funnel from "Ukończył kurs → oferta następnego z kuponem" and publish it. → "Opublikuj" names what is missing; after filling it in, it publishes.
2. As a student who bought the course, complete its last lesson. → Within a minute the code is on their home.
3. Change the first step to a chosen lesson with a limit of 1 day, and enter as another student who does nothing. → After a day they are out of the funnel, without a code.

## TC-4B-FUN-08 — The mailing service

**Preconditions:** a connected test account of MailerLite, then of ActiveCampaign; a student with a marketing consent and one without.

1. Let both go through a funnel with "Daj kupon" and "Usuń tag". → The first has the fields "OpenEduro coupon code" and "OpenEduro coupon valid until" filled in and the tag (group) removed; the second is not at the service.
2. Use the code field in an email's link: `<platform>/checkout?coupon=<field>`. → The link opens the cart; with an empty cart it says that the code waits.

## TC-4B-FUN-09 — A message to the student (ADR 0054)

**Preconditions:** a published course and product; a student with the marketing consent and one without.

1. Create a funnel that starts with either of the two (also for people added by hand) with "Powiadom klienta": a title with "{imię}", two lines of text, a button to the course, "w panelu i e-mailem". Publish it and add both students. → Within a minute both see the message at the top of their home, with their own first name; only the one with the consent gets the email, in the platform's look.
2. Use the button in the email and on the home. → Both open the course.
3. Close the message. → It is gone, also after a refresh, and the focus is not lost.
4. Let the first student into a second funnel with such a message on the same day. → The message is on their home; no second email comes.
5. Open the page of a real mail client (Gmail or Apple Mail). → "Unsubscribe" shows next to the sender, and "Wypisz się" is at the bottom of the message.
6. Press "Wypisz się" without being signed in. → The page says that no more news or offers will come. In the student's account the checkbox is empty, and at the mailing service they are unsubscribed.

## TC-4B-FUN-10 — An alert to the team

**Preconditions:** a platform with an owner, an administrator and an editor.

1. Publish a funnel with "Powiadom mnie" and let one student in. → Within a minute the owner and the administrator get an email with your text, the student's name and a link to their profile. The editor gets nothing.
2. Let three more in within the next 10 minutes. → One email with all three comes 15 minutes after the first one.

## TC-4B-FUN-11 — Dates, money and being away

1. Set "Czekaj do daty" to the next weekday and hour, on a platform with another time zone than your computer's. → The person goes on at that hour of the platform's clock.
2. Set a day more than a year away and publish. → The error is at the field.
3. Set the condition "Wydał(a) co najmniej…" to 100 PLN. Let in a student who bought for 150 PLN, and one who bought for 150 PLN and got 100 PLN back. → The first goes to "Tak", the second to "Nie".
4. Create a funnel from "Kursant zniknął → przypomnienie", set 1 day and publish. Let in two students; one opens the student area the next day. → Only the one who stayed away gets the message.

## TC-4B-FUN-12 — Ways in, and moving on

1. Create a funnel with the entry "Ukończy kurs", and complete the course as a student. → They enter with the last lesson, not before.
2. Create one with the entry for the marketing consent, and give the consent in the student's account. → They enter.
3. End a funnel with "Przenieś do innego lejka". → The person is in the other funnel; the list of the first no longer counts them.
4. Pause the other funnel and let a new student into the first. → They are in neither, and nothing failed.
5. Open a funnel made before this version. → Its entry and steps are as they were, and it still lets people in.
