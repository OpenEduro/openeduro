# 0028 — Student accounts and access

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

PLAN 2.3 opens the student area: students sign in on the platform's address, see their courses and learn (mockups `StudentLogin`, `StudentHome`, `StudentCourse`, `Lesson`, `CourseStudents`, the access part of `CourseSettings`, `EmailLoginLink`, `EmailWelcome`). Earlier ADRs left the pieces open:

- ADR 0002 and 0014: tenants are resolved by domain, a subdomain for every platform, once the first pages are served there.
- ADR 0009 and 0016: accounts live in Better Auth's `auth` schema; any plugin that creates sessions must keep the second step of two-step verification.
- ADR 0015 and 0017: the student area treats a platform with a scheduled deletion as closed.
- ADR 0018: the hosted edition counts active students through the modules' public functions; nothing in the open-source app is limited.

The developer split PLAN 2.3 into 2.3a (access: this ADR), 2.3b (learning) and 2.3c (lesson content and the onboarding step), and decided the questions below.

## Decision

**Who a student is** (developer's decision):

- A Better Auth user who is a member of the platform with the new role `student`, which has no permission. Deleting a platform deletes its students' accounts with its other members (ADR 0015), unless they belong to another platform.
- Users are installation-wide, so in a hosted edition one person has one account (email, password, name) on every platform where they learn.
- The panel needs the role `owner`, `admin` or `member`; a student is sent to the student area. Better Auth's organization endpoints list members with their emails: an account that only learns is refused on all of them but its own list of platforms, and someone who also runs a platform is refused whenever a request names (by id or address) a platform where they only learn.
- Students are added by the module functions (`ensureStudent`), not through Better Auth's invitations, so they do not count against its member cap (which stays for the team, PLAN Phase 7).

**Signing in** (developer's decision):

- A one-time link from the email (Better Auth's magic link plugin): valid 15 minutes, used once, stored hashed, without sign-up (accounts come only from enrolments). Or a password, set through the platform's own reset screens.
- A link is sent only to, and only signs in, a student-only account without two-step verification. People who run a platform sign in with their password and second step (ADR 0016); the check runs again when the link is opened.
- At most three links per address in 15 minutes; every address gets the same answer, so the screen does not tell who has an account.
- Emails to students carry the platform's name as the sender's name and in the text, never OpenEduro's, in plain text until the branded templates of Phase 3. Sending moved to `@openeduro/email`, shared with the modules.

**Addresses and sessions** (developer's decision):

- With `PLATFORM_DOMAIN` set, each platform's student area lives at `<address>.<PLATFORM_DOMAIN>`. Better Auth resolves its base URL per request from the allowed hosts, so links, redirects and cookies stay on that address: sessions are host-only, never shared across platforms (a platform's own pages may hold the creator's HTML and CSS).
- Every platform address is a trusted origin of the same site, so a change (any request but GET) must come from the address it is sent to; a page on one platform cannot send a signed-in student's changes to another.
- The app's own address serves the installation's only platform, so a self-hosted install without wildcard DNS works (the open-source app has one platform). Without `PLATFORM_DOMAIN`, that is the only address.
- Routes are in English without a locale prefix (ADR 0023): `/learn`, `/learn/courses/<address>`, `/learn/courses/<address>/lessons/<id>`, `/learn/login`. `/courses/<address>` stays for the public course page (Phase 3); `/` serves a published page of the pages module, or the student area.
- `apps/web/lib/student-platform.ts` is the one place that maps a request's host to its platform; the pages module builds on it.

**Access** (developer's decision):

- The access settings of a course live in the courses module: access duration (no limit, or 1–3650 days counted from a purchase), a prerequisite course (no cycles) and a capacity.
- The new `@openeduro/enrolments` module holds enrolments (course, user id, end of access, source) and, from 2.3b, progress. It stores user ids only; names and emails stay in `auth`.
- A creator adds a student by email with an end of access chosen in the dialog; the capacity counts enrolments whose access has not ended, under a lock. The prerequisite gates the course in the student area (2.3b), not the enrolment.
- `@openeduro/app` joins the two stores: `addStudentToCourse` makes the person a student of the platform, then enrols them; a worker job sends the welcome email with a sign-in link.
- Each month a student signs in or learns is recorded (`activeStudents`) for the hosted edition; nothing is limited.

## Alternatives considered

- **Students as users linked only by the enrolments module:** the platform's deletion would need its own clean-up of accounts, and nothing would keep students out of the panel's endpoints.
- **Cookies shared by every subdomain:** one session for all platforms, and a platform's own pages could make credentialed requests to another's.
- **Our own sign-in tokens:** Better Auth's plugin already consumes tokens atomically and stores them hashed.
- **A welcome email without a sign-in link:** one more email and step before the first lesson; the mockup has the link.

## Consequences

- New setting `PLATFORM_DOMAIN` gains a second meaning: with it, student areas use subdomains (wildcard DNS and certificates needed).
- `deleteLesson`-style clean-ups are not needed for students: enrolment rows go with the platform's tenant data, accounts with its members.
- The panel search does not list students until `Students` and `StudentDetail` (Phase 3, developer's decision).
- **Accepted for now:**
  - a refused enrolment (e.g. the course is full) can leave a new student of the platform without a course;
  - in a hosted edition, a creator who adds an address sees the name its account already has (users are installation-wide); whether the account existed is not shown;
  - anyone can use up an address's three sign-in links in 15 minutes and delay that student's sign-in (the password still works);
  - a page on a sibling platform address could set a cookie for the whole domain; creators' pages carry no scripts of their own (ADR 0022, 0026), and production cookies use the `__Secure-` prefix;
  - a creator's manual add trusts the email they type: the account's address is verified when its first link is opened;
  - emails are plain text, and the sender's address is the installation's (`EMAIL_FROM`).
