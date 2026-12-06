# 0029 — Learning progress and lesson comments

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

PLAN 2.3b lets students learn: the course page, the lesson with its player, files and audio, progress, release (drip) and completion rules, and comments (mockups `StudentHome`, `StudentCourse`, `Lesson`, their mobile versions). The rules were stored in 2.1 (ADR 0023) and the enrolments in 2.3a (ADR 0028); videos play from storage or Bunny (ADR 0025).

## Decision

**Progress** (module `@openeduro/enrolments`):

- A lesson's progress belongs to the student's enrolment: seconds watched, the last position and when it was completed.
- The player reports what was watched about every 15 seconds. The server counts at most 30 seconds per report and never more than the time that passed since the previous report allows at up to double speed (students often watch at 1.5× or 2×), never beyond the video's length, and keeps the position within it. The video's length comes from the video module on the server, never from the request. A video lesson whose rule is "Obejrzenie 90% wideo" completes when 90% of its length was watched; it has no manual button (developer's decision). A lesson with the "Ukończ" rule has the button, which can be undone.
- A course is completed when all lessons of its current program are completed (developer's decision); a course that requires it opens then. Completion follows the current program: a lesson added later reopens the course (the creator's student list catches up at the student's next step).
- What a lesson shows is decided in one place (`lessonAvailability`): the student's access (an enrolment that has not ended, a published course), the prerequisite, then the release: days after the enrolment (module and lesson) and a date, counted in the platform's time zone; the latest wins.
- The player resumes from the last position: the `<video>` element for videos from storage, player.js for Bunny's embedded player (its documented playback API).
- The enrolments module never reads the video module's tables: callers pass the videos' lengths.
- Watch time of videos played from storage is counted per month by the video module from the same reports; `watchHours` adds it to Bunny's statistics.

**Comments** (new module `@openeduro/comments`, developer's decision):

- A comment on a lesson (2–2000 characters) is seen by the course's students and its creators. Its author deletes it; the platform's owners and admins delete any. No replies, notifications or moderation queue: discussions grow with the community (Phase 6).
- Comments store user ids; names come from the `auth` schema when shown.

**Left for later (developer's decisions):** the email when a lesson opens (its text no longer promises one), captions, notifications, the student's account page (Phase 3).

## Alternatives considered

- **Completion by the player alone, or by the button alone:** the mockup's rules ("90%" or "Ukończ") are the creator's choice per lesson.
- **Counting watch time on the server from the video provider:** Bunny's statistics are not per student, and videos from storage have none.
- **Comments inside the enrolments module:** progress and discussions change for different reasons; the community will reuse comments.

## Consequences

- A student can report more watching than happened by forging requests, within real time at double speed: they only fool their own progress and the platform's watch hours.
- Only the seconds a report counted for the student's progress reach the video module's watch time.
- Deleting a lesson leaves its progress and comments behind; they no longer count or show (the progress percentage follows the current program).
- The e2e test of the phase plays a WebM from storage (Chromium in Playwright lacks H.264); Bunny's player is checked by hand.
