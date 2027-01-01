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
