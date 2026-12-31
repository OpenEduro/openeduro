# 0055 — Quizzes

- Status: Accepted
- Date: 2026-12-31
- Amends: 0031 (the "Kurs wideo" template now has a quiz)

## Context

Phase 5 starts with quizzes. A creator wants to check what a student learned, and a course should move on only when the quiz is passed. The mockups are `QuizEditor`, `StudentQuiz`, `Grading` and `EmailGraded`.

## Decision

The developer approved D1–D10 on 2026-12-31.

**A quiz is an item of the program (D1).** The courses module gets the lesson kind `quiz`, completed only by passing (`pass`). Order, release dates, progress, prerequisites and funnels work as for any lesson. A quiz cannot become a lesson of another kind, nor the other way round. The questions live in a new module, `quizzes`, which refers to the lesson by id. It tells `enrolments` when a student passed.

**Questions (D2).** One answer, several, true or false, or an open one; 2–6 answers, up to 100 questions, an optional explanation. Every question is worth one point, and a question with several answers only when exactly the right ones are chosen. The fields carry the hint "Nie pytaj o zdrowie".

**Settings (D3).** Threshold 0–100%, time 0–180 minutes (0 is no limit), 1–10 attempts or no limit, a number of questions drawn from the bank, and a random order of questions and answers. Percents are rounded down; the threshold is compared with the points, not with the rounded percent.

**The server keeps the attempt (D4).**

- An attempt has its own copy of the questions and the threshold, so a later change of the quiz changes no result.
- Answers are saved as the student gives them. When the time ends, what is saved is sent: by the browser, by the next visit or by a job, whichever comes first. Answers on their way get 10 seconds.
- A save brings only the answers changed since the last one and adds them to those there are, so an old tab never undoes another's work.
- Starting, saving and sending need access to the lesson at that moment. The end of the time and a grade do not: what was answered in time counts.
- Every change of a student's attempts at a quiz takes the same advisory lock, so a sent form, the end of the time and a grade come one after another.
- What was passed stays passed. A creator can give one more attempt to a student who used all of theirs.
- At most 20 attempts can be started in an hour, also in a quiz without a limit.

**What the student sees (D5).** After sending: the result and which answers were right. The correct answers and explanations come only after passing or after the last attempt; with no limit of attempts, only after passing. This differs from the mockup, which shows them at once and would give the next attempt away. Correct answers never reach the browser before that.

**Open answers (D6).** The creator grades each as passed, partly (half a point) or failed, with a comment. If no grade could change the result, the result shows at once; the answer is then marked "Bez oceny" and does not land on the waiting list, though it can still be graded. Otherwise the attempt waits, and no new one can start meanwhile.

**Grading (D7).** A tab "Oceny" in the course: those waiting, the oldest first, or all. The dashboard's "Do zrobienia" counts the waiting ones. After a grade the student gets an email with the result and the comments.

**Editor (D8).** A full-screen editor: the list of questions with dragging and ↑ ↓, the settings, and a preview that is checked in the browser and saved nowhere. Everything is saved at once with a revision, so a second tab cannot overwrite the first. A course with an empty quiz cannot be published; a copy of a course copies its quizzes without results. `packages/app` composes both, because the courses module does not know about quizzes.

**Data (D9).** Quizzes and attempts are in the platform's export, and a student's attempts in their own copy of the data. An attempt that is not sent yet shows there only what was answered, never what is right. Attempts are deleted with the account. The event payloads carry the attempt's id only.

**Left out (D10).** Certificates, assignments and the "new work" email to the creator (their own items of Phase 5), images in questions, importing questions, statistics, public quizzes, and passing a quiz as the completion of an ordinary lesson.

## Alternatives considered

- **Quizzes inside the courses module.** One table less to refer to, but the module would take over attempts, time and grading.
- **A quiz as a block in a lesson's content.** Lessons would need two kinds of completion at once, and the page document would hold the answers' key.
- **Questions as rows of their own.** Nothing reads a single question; the quiz is always loaded and saved whole, and an attempt needs a copy anyway. They are one JSON column, checked by a schema when saved.
- **Counting the time in the browser.** Easy to stop. The browser only shows the server's time.

## Consequences

- The "Kurs wideo" template brings an empty quiz, so the creator has to write or delete it before publishing.
- Deleting a quiz from the program leaves its questions and results in the database: they are not shown, but stay in the exports and are deleted with the account or the platform.
- There are no comments under a quiz.
- A published course can lose its last question only by deleting the quiz: the editor does not save an empty one. Adding a new quiz to a published course is possible; until it has questions, students read "Quiz nie jest jeszcze gotowy".
- A creator can change a grade. A passed quiz stays passed even if the new grade is lower.
