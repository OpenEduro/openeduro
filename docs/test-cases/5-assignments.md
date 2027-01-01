# Assignments (PLAN Phase 5, ADR 0056)

Automated counterpart: `apps/web/e2e/assignments.spec.ts` and `modules/assignments/test`. Mockups: `AssignmentEditor`, `StudentAssignment`, `Grading`, `EmailGraded`.

**Preconditions for all cases:** `pnpm db:migrate`, `pnpm storage:setup`, `pnpm dev` with the worker, the demo platform, a course with one module and a student added to it.

## TC-5-ASG-01 — Look and copy of the editor

**Mockup:** `AssignmentEditor`. Differs on purpose: the formats are picked from a list.

1. Add a lesson of the kind "Zadanie domowe". → The full-screen editor opens with the instructions and what can be handed in on the left, the grading, the due date and the place in the program on the right.
2. Turn "Plik" off and on. → The formats and the size show only when they matter.
3. Choose "X dni od udostępnienia lekcji". → The number of days appears under it.
4. Compare with the mockup in light and dark mode, on a computer and on a phone. → Same sections; nothing goes outside the screen on a phone.
5. Switch the panel to English and repeat step 1. → No Polish text left, except what you typed.

## TC-5-ASG-02 — Two tabs

1. Open the same assignment in two tabs. Change and save it in the first, then in the second. → The second save is refused with a text that says the assignment was changed in another tab.
2. As the student, open the assignment in two tabs and hand it in in the first. In the second, press "Oddaj zadanie". → The page shows "Czeka na ocenę"; nothing is sent twice.

## TC-5-ASG-03 — A large file

**Preconditions:** a file of at least 500 MB and an assignment that takes it.

1. Drag the file onto the field. → The progress moves, "Anuluj wysyłanie" is there, and leaving the page asks first.
2. Turn the network off for 10 seconds and on again. → The sending goes on.
3. Close the tab while a file is sent, open the assignment again, type a text and hand it in. → It is handed in without the file.
4. Send a file again and turn the network off for two minutes. → A message says the sending was interrupted; the text you typed is still there.
5. Cancel another sending. → The field is empty again and no error shows.

## TC-5-ASG-04 — Recording on real devices

Do all steps in Chrome on a computer, Safari on a Mac, Safari on an iPhone and Chrome on Android.

1. Press "Nagraj z kamery" and allow the camera. → You see yourself, without sound from the speakers.
2. Record 30 seconds, stop, play. → Picture and sound are in step.
3. Press "Nagraj od nowa", record again, then "Użyj tego nagrania". → The sending starts, the camera's light is off, and the recording plays on the page.
4. Hand it in and open it in "Oceny" in another browser. → It plays there; if not, it can be downloaded and played.
5. Repeat with "Nagraj głos".
6. Refuse the camera's permission. → The text says how to allow it and that a file can be sent instead.
7. While recording, unplug the camera, or lock the phone or answer a call. → What was recorded until then can be played or discarded.
8. Open the camera and unplug it before recording. → The text says that the camera is not available.

## TC-5-ASG-05 — The limits of a recording

1. Record for more than 10 minutes. → It stops by itself at 10:00 and says why.
2. Set the largest file to 2 MB, then to 5 MB, and record with the camera. → It stops before the limit, says why, and the recording can be handed in.

## TC-5-ASG-06 — Keyboard and screen reader

1. Hand in a file and a recording with the keyboard only. → The focus is always visible and never lost: when a recording starts, stops or is used, it goes to the next button.
2. Listen while a file is sent and while you record. → The start and the end are read, not every second.
3. Press "Oddaj zadanie" with nothing added. → The focus goes to the field and the error is read with it.
4. Grade with the keyboard only. → The decision is read when the points change.

## TC-5-ASG-07 — Due date

**Preconditions:** an assignment due 1 day after the lesson opens, and a student added two days ago.

1. Open it as that student. → The due date has passed, the text says that work is still accepted.
2. Hand it in. → "Po terminie" shows for the student and in "Oceny".
3. Add another student today. → Their due date is tomorrow.

## TC-5-ASG-08 — Grading

**Mockup:** `Grading`. Differs on purpose: the decision follows from the points.

1. Hand in, one after another: an MP4, an MP3, a JPG, a PDF and a DOCX (as different students). → The first two play in place, the picture shows, the others are downloaded. The note says that the file comes from a student.
2. Type points below the threshold without a comment. → The comment is asked for.
3. Pass the work, then change the points to fewer than the threshold. → Refused: passed work stays passed.
4. As an instructor (a member without the administrator role), open "Oceny". → The work can be read, not graded.
5. In a course with a quiz and an assignment, switch between "Zadania" and "Quizy". → Each has its own list and count.

## TC-5-ASG-09 — Emails

**Mockup:** `EmailGraded`

1. Grade work below the threshold, then above. Read both emails in Mailpit, in Polish and for a student with English. → The points, the threshold, the comment, the attempts left and the due date; the button leads to the assignment.
2. Hand in three pieces of work as different students within a few minutes. → The owner and the administrators get an email about the first at once. An hour later one email tells of the other two.
3. Turn "Powiadamiaj e-mailem" off and hand in again. → No email.
4. Do the same for a quiz with an open question. → The same, with the quiz's title.

## TC-5-ASG-10 — Copy, export and deletion

1. Copy the course. → The copy has the assignment with its settings and nobody's work.
2. Download the platform's data. → `assignments` and `submissions` are there.
3. As the student, download your data, then delete the account. → The copy has the texts, grades and file names. After the deletion the work is gone from "Oceny" and the files from storage.
