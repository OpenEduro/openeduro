# Phase 5 — Quizzes, certificates, bookings: development log

## 2026-12-31 — Quizzes

- **Item:** Phase 5, "Quizzes", with its screens `QuizEditor`, `StudentQuiz`, `Grading` and the email `EmailGraded`. Developer's decisions D1–D10 in ADR 0055.
- **Built:**
  - `@openeduro/quizzes` (new): quizzes, attempts and extra attempts (migration `QuizzesInit`), the rules shared with the browser, the job that ends an attempt when its time is over, the event `quizzes.attempt-graded`.
  - `@openeduro/courses`: the lesson kind `quiz` with the completion `pass`; a quiz in the "Kurs wideo" template. `@openeduro/enrolments`: `workOnLesson`, `passLesson`.
  - `@openeduro/app`: copying a course with its quizzes, refusing to publish an empty quiz, the email after a grade, attempts in a student's data and in account deletion. `@openeduro/email`: `quizGradedEmail`.
  - `apps/web`: the quiz editor with a preview, the quiz in the student area, the course's tab "Oceny", quizzes to grade in "Do zrobienia", quizzes and attempts in the platform's export.
- **Tests:** `modules/quizzes/test` (rules, attempts, time, grading, isolation), the cases in the courses, enrolments, email, app and web tests; e2e `quizzes.spec.ts`; manual `docs/test-cases/5-quizzes.md`.
- **Review** (security and React); fixed: a student's copy of their data told which answers of an unsent attempt were right; answers could be saved and sent after the access to the course ended; a second tab or the browser's Back could wipe saved answers; a failed send stopped the saving; the focus was lost after a start, a grade and a removed answer.
- **Differences from the mockups:** correct answers wait until the quiz is passed or the attempts are used up; no comments under a quiz; the tab "Oceny" has no number, the filter in it has; no certificate option yet.
- **After merging:** `pnpm install` (new package), `pnpm db:migrate` (a migration and two job queues), then restart `pnpm dev`.

## 2027-01-01 — Assignments

- **Item:** Phase 5, "Assignments", with its screens `AssignmentEditor`, `StudentAssignment`, `Grading` and the email `EmailGraded`. Developer's decisions D1–D10 in ADR 0056.
- **Built:**
  - `@openeduro/assignments` (new): assignments, the students' work with its files, extra attempts and the queue of the team's email (migration `AssignmentsInit`), the rules shared with the browser, the job that deletes unfinished uploads, the events `submission-sent` and `submission-graded`.
  - `@openeduro/courses`: the lesson kind `assignment`. `@openeduro/enrolments`: `lessonOpenedOn`. `@openeduro/files`: the purpose `submission`. `@openeduro/quizzes`: the setting `notify` (migration `QuizNotify`) and the event `attempt-waiting`.
  - `@openeduro/app`: copying and publishing a course with its quizzes and assignments, the emails about work, work in a student's data and in account deletion; `pnpm storage:setup` also allows uploads from the student areas. `@openeduro/email`: `assignmentGradedEmail`, `newWorkEmail`.
  - `apps/web`: the assignment editor, the assignment in the student area with the recorder, "Oceny" for both kinds, assignments to grade in "Do zrobienia", assignments and work in the platform's export.
- **Tests:** `modules/assignments/test` (rules, files, attempts, due dates, grading, alerts, isolation), the cases in the courses, enrolments, files, quizzes, email, app and web tests; e2e `assignments.spec.ts` with Chromium's made-up camera; manual `docs/test-cases/5-assignments.md`. The team's email is covered by the app's tests only: it goes out at most hourly, so an e2e run cannot wait for it.
- **Review** (security and React): no way found to another person's or platform's work. Fixed: a transfer that broke off blocked handing in a text for a day; a file the creator no longer accepts could be handed in unseen; a recording could pass a small size limit and be lost; a lost camera was not noticed; links left the page without asking; the missing-work error and the size unit were not read by a screen reader. Left as they are: the parts of a file already started can still be signed after access ends (one file of a fixed size, which cannot be handed in), and a file that arrived but was not handed in is kept for its student (ADR 0056).
- **Differences from the mockups:** file formats are picked, not typed; the decision follows from the points; the microphone alone can be recorded; the file's length is not shown in the list.
- **Open:** recording on Safari and iPhone is checked by hand (TC-5-ASG-04).
- **After merging:** `pnpm install` (new package), `pnpm db:migrate` (two migrations and new job queues), `pnpm storage:setup` (uploads from the student areas), then restart `pnpm dev`.

## 2027-01-01 — Certificates

- **Item:** Phase 5, "Certificates", with its screens `CertificateEditor`, `CertificatesIssued`, `StudentCertificate`, `CertificateVerify` and the email `EmailCertificate`. Developer's decisions D1–D10 in ADR 0057.
- **Built:**
  - `@openeduro/certificates` (new): a course's settings, issued certificates, the counter of numbers, who waits for a name (migration `CertificatesInit`), the texts shared by the screen and the PDF, the PDF with its QR code, the events `issued`, `revoked` and `due`.
  - `@openeduro/courses`: the template "Kurs z certyfikatem". `@openeduro/enrolments`: `courseCompletions`, `isEnrolled`. `@openeduro/pages`: the reserved address `/c`.
  - `@openeduro/app`: issuing when a course is completed, by hand and after the student typed a name, the emails, copying the settings with a course, certificates in a student's data and in account deletion. `@openeduro/email`: `certificateEmail`, `certificateRevokedEmail`.
  - `apps/web`: the course's tab "Certyfikat" with a live preview, the list of issued certificates, the tab and the certificate in the student area, the public check at `/c`, settings and certificates in the platform's export.
- **Tests:** `modules/certificates/test` (rules, numbers, issuing, lists, PDF, isolation), the cases in the courses, enrolments, email, app and web tests; e2e `certificates.spec.ts`; manual `docs/test-cases/5-certificates.md`.
- **Review** (security and React):
  - Fixed: a stale wait for a name could give a second certificate after the first was revoked; issuing could overlap with the deletion of the account; the certificate was cut off on phones; the form for the name showed while certificates were switched off; focus was lost after issuing; an old error stayed in a reopened dialog; "Anuluj" during a save showed old values as saved.
  - Left: the limit on checked numbers trusts the proxy's `X-Forwarded-For`, like the other public forms.
- **Differences from the mockups:** no switch in the course's settings or in the quiz; the number shows initials, not the name; the QR code is in the PDF only; the revoke dialog opens from a row, so the number is not typed; no badge, logo or signature picture.
- **Open:** the filled-in LinkedIn form and a phone reading the QR code are checked by hand (TC-5-CERT-04).
- **After merging:** `pnpm install` (new package and library), `pnpm db:migrate` (a migration and new job queues), then restart `pnpm dev`.

## 2027-01-01 — Bookings (1 of 2)

- **Item:** Phase 5, "Bookings", with its screens `Bookings`, `Availability`, `BookingPage`, `StudentBookings` and the email `EmailBooking`. Developer's decisions D1–D11 in ADR 0058. Google Calendar, Meet and Zoom come in the second pull request.
- **Built:**
  - `@openeduro/booking` (new): open hours, meeting types, packages and meetings (migration `BookingInit`, with an exclusion constraint against double booking), free times across time zones, holding, moving and cancelling, the calendar file, the events `confirmed`, `changed`, `canceled`, `hold-ends`, `reminder-due` and `answer-ends`.
  - `@openeduro/products`: the kind `meetings` (migration `ProductMeetings`). `@openeduro/payments`: `orderAccess`. `@openeduro/pages`: the reserved address `/booking`.
  - `@openeduro/app`: paying for a held meeting, refunds, packages from orders and given access, the emails to clients and the team, meetings in the sitemap, in a student's data and in account deletion. `@openeduro/email`: the emails of `EmailBooking`.
  - `apps/web`: "Rezerwacje" with availability and types, the public `/booking` with its payment and confirmation, "Spotkania" in the student area, meetings in the catalogue, at the student, on the dashboard and in the platform's export. The start of a payment is shared with the checkout (`lib/payment-start.ts`).
- **Tests:** `modules/booking/test` (hours, time zones, holding, packages, changes, isolation), `packages/app/test/booking.test.ts`, the cases in the products, email, app and web tests; e2e `bookings.spec.ts`; manual `docs/test-cases/5-bookings.md`. The end of a hold is covered by the app's tests only, as an e2e run cannot wait 15 minutes.
- **Review** (security and React):
  - Fixed: two tabs paying for one meeting could take the money twice and keep one payment; the exclusion constraint was missing; the end of a hold gave the time away when Stripe did not answer; a refund was tried too few times; an ended hold blocked its time until its job came; the refusal of a fourth free meeting told a stranger that an address belongs to a client; one address could be sent many emails.
  - Fixed on the screens: a choice could change while it was being saved; the pay page showed an old deadline; focus was lost after coming back from Stripe; a move offered the current time; meetings showed no time zone; a failed load of free times had no way to try again; buttons without a client's name had no label.
  - Left: no limit on unconfirmed holds for a whole platform (ADR 0058).
- **Also fixed:** issuing a certificate by hand sometimes did not move the focus to the field it had just asked for.
- **Differences from the mockups:** free times are picked in a calendar with hours; the list is filtered with pills under the links to its sections; a week without open hours can be saved and closes the calendar; the places are on site and an own link until the second pull request.
- **Open:** the second pull request with Google and Zoom; a lawyer's check of the withdrawal texts for a meeting and for a package (ADR 0058).
- **After merging:** `pnpm install` (new package), `pnpm db:migrate` (two migrations, the extension `btree_gist` and new job queues), then restart `pnpm dev`. A page of a creator at `/booking` is no longer reachable; the address is reserved.

## 2027-01-01 — Fix: the platform's address on a real server

- **Item:** a fix in Phase 5, "Quizzes", and in the students' emails (ADR 0028, 0036). No ADR: no decision changed.
- **Problem:** on a server whose public address differs from the one Next.js listens on, and everywhere with more than one platform, `request.url` and a server action passed on by Next.js have the server's own address. The platform was not found there, so a student who left a quiz right after an answer lost it, and the emails for a new password, a new address and its confirmation came in OpenEduro's name. In tests both addresses are `localhost` and there is one platform, which hid it.
- **Built:**
  - `@openeduro/auth`: the platform of these emails comes from the link Better Auth built.
  - `apps/web`: the last answers go to the route handler `/learn/api/quiz-answers`, like the player's last report to `/learn/api/watch`; both share `lib/send-on-leave.ts` and `lib/leave-request.ts`.
- **Tests:** `packages/auth/test/students.test.ts` calls the way a server does (four of its tests failed before the fix); `lib/quiz-answers-route.test.ts`; e2e `quizzes.spec.ts` (the save on leaving, and nobody else's attempt); manual TC-5-QUIZ-09 and TC-3-EM-04. Also tried on a local server with another public address, and with a second platform in the e2e database.
- **Open:** the e2e tests still run with one address for both. An answer chosen just before the tab is closed is still only warned about by the browser.
- **After merging:** nothing to run; restart `pnpm dev`.

## 2027-01-01 — Bookings (2 of 2)

- **Item:** Phase 5, "Bookings": Google Calendar, Google Meet and Zoom (ADR 0059). With it the phase's items are done.
- **Built:**
  - `@openeduro/booking`: the clients of Google and Zoom, connections with sealed keys (migration `MeetingServices`), busy times of the primary calendar in the free times, `syncMeeting` with its retries, the places `meet` and `zoom`, the events `linked` and `sync-due`, and a fake of both services for tests (`./testing`).
  - `@openeduro/app`: a job that keeps the services up to date, and confirmations that wait for their link. `@openeduro/email`: the new places, the link that comes later, and the team's note about a missing one.
  - `apps/web`: "Kalendarz i spotkania" on "Integracje", the way to Google and back (`/api/calendar/google`), the calendar's card on "Dostępność", four places in a meeting type, and "Brak linku" in the lists.
  - A guide for the installation and for creators: `docs/integrations/google-zoom.md`.
- **Tests:** `modules/booking/test/services.test.ts` and `booking.test.ts` (isolation), `packages/app/test/booking.test.ts`, the email and web tests; e2e `bookings.spec.ts` against a stub of both services; manual TC-5-BOOK-08 to 10.
- **Review** (security and React):
  - Fixed: a booking could use old busy times while another visitor's question to Google was waiting; a deleted client's name could stay in the calendar when a job was already under way; connecting a service and a running job could block each other; any refusal of Google disconnected the calendar; a Zoom meeting could stay without a link after its type left Zoom and came back; a late payment ignored the calendar; an error while connecting could put the account's address in the log.
  - Fixed on the screens: the message after connecting came back once Google was disconnected, and a screen reader did not read it; cancelled and past meetings kept "Brak linku"; a broken connection still offered its place for new types; the way to connect a missing service was hard to reach.
  - Left: two platforms with one Google account lose the permission together (ADR 0059).
- **Differences from the mockups:** the calendar's card links to "Integracje" instead of connecting there; a place whose service is not connected is shown, but cannot be chosen.
- **Open:** not yet tried with real accounts of Google and Zoom (TC-5-BOOK-08, 09); whether Zoom's free plan can create the app; Google's verification for an installation with many creators.
- **After merging:** `pnpm db:migrate` (one migration and new job queues), then restart `pnpm dev`. For Google, the two new variables of `.env.example`.
