# Quizzes (PLAN Phase 5, ADR 0055)

Automated counterpart: `apps/web/e2e/quizzes.spec.ts` and `modules/quizzes/test`. Mockups: `QuizEditor`, `StudentQuiz`, `Grading`, `EmailGraded`.

**Preconditions for all cases:** `pnpm db:migrate`, `pnpm dev` with the worker, the demo platform, a course with one module and a student added to it.

## TC-5-QUIZ-01 — Look and copy of the editor

**Mockup:** `QuizEditor`

1. Add a lesson of the kind "Quiz". → The full-screen editor opens with "Dodaj pierwsze pytanie".
2. Write one question of each type, with an explanation. → The list is on the left with the settings under it, the question on the right. The right answer is marked beside its text.
3. Drag a question by ⋮⋮ to another place. → It follows the pointer and stays there.
4. Press "Podgląd jako kursant", answer and check. → The quiz looks as in the student area, "Wynik nie jest nigdzie zapisywany" is said, and the course shows no attempt.
5. Compare with the mockup in light and dark mode, on a computer and on a phone. → Same layout; nothing goes outside the screen on a phone.
6. Switch the panel to English and repeat step 1. → No Polish text left, except what you typed.

## TC-5-QUIZ-02 — Two tabs

1. Open the same quiz in two tabs. Change and save it in the first, then in the second.
2. → The second save is refused with a text that says the quiz was changed in another tab; nothing is overwritten.

## TC-5-QUIZ-03 — Keyboard and screen reader

1. With the keyboard only, add a question, choose its type, mark the right answer, move the question with ↑ ↓ and delete it. → The focus is always visible and never lost; the new position and the deletion are read out.
2. Save with an empty question. → The focus goes to its first wrong field and the error is read with it.
3. As the student, answer a quiz with the keyboard only and send it with one answer missing. → The focus goes to that question; after sending, the result is read.
4. In a quiz with a time limit, listen for the last minutes. → The time left is read now and then, not every second.

## TC-5-QUIZ-04 — Time

**Preconditions:** a quiz with a limit of 1 minute and two questions.

1. Start it, answer one question, wait for the end. → "Czas minął", then the result with one answer missing.
2. Start again, answer one question and close the browser at once after "Odpowiedzi zapisane". Come back after two minutes. → The attempt was sent by itself, with the answer you gave.
3. Start again and turn off the network. Answer a question. → "Nie zapisano. Sprawdź połączenie."; after the network is back the answer is saved.
4. Set the computer's clock an hour ahead and start again. → The time left is still right.

## TC-5-QUIZ-05 — What the student sees of the answers

**Mockup:** `StudentQuiz`. Differs on purpose: the correct answers wait (ADR 0055, D5).

1. Fail with attempts left. → Which answers were right and wrong, no correct answers, "Spróbuj ponownie".
2. Fail the last attempt. → Now the correct answers and explanations show, and the text says there are no attempts left.
3. As another student, pass at the first try. → The correct answers show, the lesson is completed and the progress grows.

## TC-5-QUIZ-06 — Grading and the email

**Mockups:** `Grading`, `EmailGraded`

**Preconditions:** a quiz with an open question whose grade decides, sent by the student.

1. Open Pulpit. → "Do zrobienia" names the course and how many quizzes wait.
2. Open it, choose the student, grade "Częściowo" with a comment. → The list moves on, the snackbar says the student gets an email.
3. Read the email in Mailpit, in Polish and for a course of an English platform. → The result, the threshold, the comment and a button to the quiz; the platform's name and colour.
4. As an instructor (a member without the administrator role), open "Oceny". → The attempts can be read, not graded.

## TC-5-QUIZ-07 — Changing a quiz in use

1. While a student is answering, change a question and the threshold, and save. → The student's attempt is unchanged; the next one uses the new version.
2. Copy the course. → The copy has the quizzes and no results.
3. Delete the quiz from the program. → It leaves the student's program and "Oceny"; the progress is counted without it.

## TC-5-QUIZ-08 — Data

1. Ustawienia › Dane: export the platform. → The file has `quizzes` and `quizAttempts`.
2. As the student: Konto › "Pobierz dane". → Their attempts are there; correct answers only for quizzes they passed.
3. Delete the student's account. → "Oceny" no longer lists their attempts.

## TC-5-QUIZ-09 — Leaving right after an answer, on a server

**Preconditions:** the app runs behind its public address (e.g. `https://kursy.example.com`), not on `localhost`. Locally the address of the app and of the server are the same, which hides mistakes here.

1. As the student, start a quiz, choose an answer and at once (before "Odpowiedzi zapisane") open the course by its link above the quiz.
2. Come back with the browser's Back. → The answer is still chosen.
3. Repeat on a phone. → The same.
