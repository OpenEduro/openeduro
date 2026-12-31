# Phase 5 — Quizzes, certificates, bookings: development log

## 2026-12-31 — Quizzes

- **Item:** Phase 5, "Quizzes", with its screens `QuizEditor`, `StudentQuiz`, `Grading` and the email `EmailGraded`. Developer's decisions D1–D10 in ADR 0055.
- **Built:**
  - `@openeduro/quizzes` (new): quizzes, attempts and extra attempts (migration `QuizzesInit`), the rules shared with the browser, the job that ends an attempt when its time is over, the event `quizzes.attempt-graded`.
  - `@openeduro/courses`: the lesson kind `quiz` with the completion `pass`; a quiz in the "Kurs wideo" template. `@openeduro/enrolments`: `workOnLesson`, `passLesson`.
  - `@openeduro/app`: copying a course with its quizzes, refusing to publish an empty quiz, the email after a grade, attempts in a student's data and in account deletion. `@openeduro/email`: `quizGradedEmail`.
  - `apps/web`: the quiz editor with a preview, the quiz in the student area, the course's tab "Oceny", quizzes to grade in "Do zrobienia", quizzes and attempts in the platform's export.
- **Tests:** `modules/quizzes/test` (rules, attempts, time, grading, isolation), the cases in the courses, enrolments, email, app and web tests; e2e `quizzes.spec.ts`; manual `docs/test-cases/5-quizzes.md`. An older test in `funnels.spec.ts` that failed now and then waits for the moved step's focus.
- **Review** (security and React); fixed: a student's copy of their data told which answers of an unsent attempt were right; answers could be saved and sent after the access to the course ended; a second tab or the browser's Back could wipe saved answers; a failed send stopped the saving; the focus was lost after a start, a grade and a removed answer.
- **Differences from the mockups:** correct answers wait until the quiz is passed or the attempts are used up; no comments under a quiz; the tab "Oceny" has no number, the filter in it has; no certificate option yet.
- **After merging:** `pnpm install` (new package), `pnpm db:migrate` (a migration and two job queues), then restart `pnpm dev`.
