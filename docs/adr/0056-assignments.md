# 0056 — Assignments

- Status: Accepted
- Date: 2027-01-01
- Amends: 0025 (student areas may send files to storage), 0055 (an email about open answers to grade)

## Context

After quizzes, Phase 5 brings homework: the student hands in a file, a recording or a text, and the creator grades it. The mockups are `AssignmentEditor`, `StudentAssignment`, `Grading` and `EmailGraded`.

## Decision

The developer approved D1–D10 on 2027-01-01.

**An assignment is an item of the program (D1).** The courses module gets the lesson kind `assignment`, completed only by passing, like a quiz. Order, release dates, progress, prerequisites and funnels work as for any lesson. Everything else lives in a new module, `assignments`, which refers to the lesson by id.

**What is handed in (D2).** The creator allows at least one of: a file, a recording, a text (up to 3000 characters). One attempt holds one file or recording, the text and a message to the author (up to 500 characters). File formats are picked from a list instead of typed, as in the mockup, so none can be misspelt. The size limit is 1–2048 MB.

**Recording in the browser (D3).** The camera or the microphone, with the browser's own `MediaRecorder` and no new library. At most 10 minutes; the student plays the recording before using it. It stops by itself at the time or size limit. MP4 is preferred, WebM is the fallback. A ready file can always be sent instead.

**Due date (D4).** None, or 1–90 days from the day the lesson opened for that student; for a lesson that was open before the assignment was written, from the day it was written. Late work is accepted and marked "Po terminie".

**Points decide (D5).** The creator types the points, and the threshold turns them into "Zaliczone" or "Do poprawy". The mockup asks for both, which could contradict each other. Below the threshold a comment is required.

**Attempts (D6).** 1–5. No new work while one waits. Work below the threshold after the last attempt is "Niezaliczone"; the creator can give one more attempt. What was passed stays passed.

**Grading (D7).** The tab "Oceny" serves assignments and quizzes, with a filter when the course has both. Videos and audio play in place, pictures are shown, other files are downloaded. "Do zrobienia" counts both.

**Emails (D8).** The student hears about each grade: the points, the comment, the attempts left. The team hears about new work: the first email at once, the next ones together at most once an hour. It is switched on per assignment, and per quiz with open questions. It lists lessons and counts, never names.

**Files and data (D9).**

- Files are private: signed links that expire, for the student who sent them and the platform's team. A file goes to storage in signed parts (ADR 0025), straight from the student area, so the bucket's CORS rule now also names `*.<PLATFORM_DOMAIN>`.
- At most 20 files can be started in an hour for one assignment. A file whose sending was not finished is deleted after a day, and does not stop the student from handing in a text; one that was replaced or removed is deleted at once. A file that arrived waits for its student to hand it in, for as long as the account exists.
- Work is in the platform's export and, with the names of its files, in the student's own copy of the data. It is deleted with the account, files included.
- There is no antivirus scan. The grading screen warns that the file comes from a student.

**Editor (D10).** A full-screen editor like the quiz's: everything is saved at once with a revision. A course with an assignment without instructions cannot be published. A copy of a course copies its assignments without anybody's work.

**Left out.** Several files in one attempt, peer grading, reminders of the due date, comments on a moment of a recording, plagiarism checks, and certificates (their own item).

## Alternatives considered

- **Assignments inside the quizzes module.** They share the tab and the notion of an attempt, but not questions, time or marks; each would carry the other's fields.
- **A recording library.** The browsers' own recorder does what is needed; a library adds weight and a licence to check, and does not remove the differences between browsers.
- **One email per piece of work.** A group that hands in on the same evening would flood the creator.
- **Files through our server.** Simpler CORS, but a 2 GB file would pass through the web process.

## Consequences

- After this change, and whenever `BETTER_AUTH_URL` or `PLATFORM_DOMAIN` changes, `pnpm storage:setup` has to be run once; until then students cannot send files. The storage must accept a wildcard in CORS origins, as S3 and SeaweedFS do. For one that does not, `S3_CORS_ORIGINS` names the addresses.
- A phone's own MOV recording does not play in every browser; the creator can download it.
- A recording made by the browser as WebM may show no length until it has been played.
- Deleting an assignment from the program leaves its work in the database and storage: it is not shown, but stays in the exports and is deleted with the account or the platform.
- Changed points, threshold or due date apply to the work sent afterwards.
- There are no comments under an assignment.
- Following a link with an unfinished recording, text or transfer asks first. The browser's Back button does not ask.
- When the creator changes what is accepted, a file already sent but not handed in is refused and stays in sight until the student removes it.
