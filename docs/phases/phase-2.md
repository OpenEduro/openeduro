# Phase 2 — Courses and video: development log

What was actually built in Phase 2 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-03 — Job queue maintenance

- **Item:** Phase 2, "Job queue maintenance" (asked for by ADR 0010 before the first module with `job` listeners; those shipped in 1.7b). Developer's decisions while planning: the worker does the maintenance as the application role (not a separate role, not the owner), finished jobs are kept a day.
- **Change:** PR (this branch, `feat/2-job-queue-maintenance`).
- **Built:**
  - `@openeduro/platform`:
    - `startJobQueue`: pg-boss's own timers stay off (`supervise: false`); a maintenance pass expires stuck jobs at most once a minute and deletes old ones at most once an hour per queue. Index rebuilds, the warning and queue statistics tables and the vacuum checks are off in every instance, since they need rights the role does not have;
    - `startWorker` runs a pass when it starts, in the background, and then every 30 seconds, one at a time: a job whose expiry passed while no worker ran is retried at once, and a failed pass is logged while the worker still runs jobs. The event bus in `apps/web` does not maintain;
    - the worker logs each failed attempt with the queue, job id, error class and code (e.g. a PostgreSQL SQLSTATE; no payload, no error message); pg-boss's warnings are logged by their message only;
    - `JOB_RETENTION`: active jobs expire after 15 minutes, finished (completed, failed, cancelled) jobs are deleted after a day, waiting jobs after 14 days from when they may start;
    - `pnpm db:migrate` creates queues with that retention and updates queues created earlier; the application role also gets `UPDATE` on the queue list's claim and counter columns and `SELECT`, `DELETE` on `job_dependency`, never on a queue's settings.
  - ADR 0021; ADR 0010's status points to it. PLAN: the item is ticked; so is the Phase 0 ECC rules item, done in `f62e194` but never ticked.
- **Tests:**
  - `packages/platform/test/job-maintenance.test.ts`: new queues get the retention, and older queues get it on the next migrate with their other settings kept; a pass as the application role retries a job active past its expiry and leaves a running one alone; the worker does so as soon as it starts, and still starts (logging the failure) when the role lacks the grants; completed, failed and cancelled jobs older than a day are deleted, newer ones stay; warnings are logged without their data.
  - `packages/platform/test/rls-coverage.test.ts`: the application role may update exactly the queue list's claims and counters, none of a queue's settings, may not insert or delete queues, and may delete dependency rows.
  - `packages/platform/test/events.test.ts`: a failed attempt is logged with its queue and job id, never its payload or error message.

  All were written first and seen failing (`permission denied for table queue` and `… table version`, pg-boss's default retention, the worker leaving the job active, nothing logged), except the warning test, written right after its code during the review.
  - E2E: nothing changes in the browser. The whole Playwright suite runs with the worker's maintenance on.
  - Manual: `docs/test-cases/2.0-job-queue-maintenance.md` TC-2.0-01 … 03.

- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical or high security findings.
  - **Fixed:**
    - pg-boss's `supervise` option also started its flow poll, which logged `permission denied for table version` every 5 seconds (seen in the e2e log); the worker now drives the passes itself;
    - the first pass ran before the worker fetched any job, so a long one delayed the jobs, and a failed one stopped the worker from starting (e.g. before `pnpm db:migrate`);
    - failed jobs are deleted after a day and nothing logged them;
    - the worker test could see the retried job already running on a slow machine; the migrate test did not check every retention field or that other settings are kept; the grant test did not pin the exact columns;
    - pg-boss's warnings went nowhere;
    - the docs said a crashed job is retried right after a restart; it is retried once its 15-minute expiry has passed.
  - **Accepted (ADR 0021):** a compromised application role can stop a queue's maintenance by moving its claim; a job waiting more than 14 days past its start is deleted; jobs queued before a migrate keep their old retention; a migrate undoes manual changes to a queue's retention; a pg-boss upgrade that renames a granted column fails the migrate in CI.
  - ADR 0010's body still describes maintenance as off; only its status points to ADR 0021, as for earlier superseded ADRs.
- **Deviations:** the worker drives the maintenance itself instead of pg-boss's `supervise` option (found in review, see above), and runs a first pass when it starts. The failure and warning logs came from the review.
- **Follow-ups:**
  - Index rebuilds stay off; check the job table's bloat in the Phase 7 load test (ADR 0021).
  - A per-listener retention or expiry (e.g. a long-running job), and a dead-letter queue for the platform deletion, when needed.
  - After merging: run `pnpm db:migrate` once, so existing queues get the retention and the role its grants.

## 2026-12-04 — 2.1 Courses

- **Item:** 2.1 (PLAN Phase 2 split into 2.1, 2.2 and 2.3 by the developer, ADR 0023). Developer's decisions while planning: price, access, prerequisite, capacity, certificate and community wait for the modules that use them; a lesson's content comes with the page builder after 1.10 B3; public routes are in English (`/courses/<slug>`).
- **Change:** PR (this branch, `feat/2.1-courses`).
- **Built:**
  - `@openeduro/courses` (`modules/courses`):
    - tables `course`, `course_module`, `course_lesson` (migration `Migration20261203221502CourseInit`, generated; forced RLS, foreign keys with `on delete cascade`, indexes);
    - courses: create empty or as a copy (after the usage gate), list by title with search that ignores case and Polish letters, address and visibility, publish (needs a lesson) and unpublish, panel search, data export;
    - program: modules and lessons with release and completion rules and free preview, moves within and across modules, deleting a module by moving or deleting its lessons; each change locks the course row;
    - every parent is looked up through RLS, so nothing is attached to another platform's course.
  - `@openeduro/platform`: `search` in `defineModule` and `searchModules()`; `schemaDrift()`; `renderMigration()`/`tablesOf()`; `UsageGate.canCreate()`; `@openeduro/platform/testing` with `refusingUsageGate()`.
  - `@openeduro/app`: `pnpm db:migration <module> <Name>`; the courses module installed. New migrations give the `i18n` and `organization` tables MikroORM's index, constraint and policy names (`Migration20261204000000I18nOrmNames`, `Migration20261204000000OrganizationOrmNames`).
  - `@openeduro/testing`: `expectTenantIsolation({ owner })`.
  - `@openeduro/config`: ESLint with type information and `no-floating-promises`.
  - `@openeduro/ui`: `DataList` takes its own no-results content and shows its label as the search placeholder; `Dialog` takes `onCloseAutoFocus`.
  - `apps/web`:
    - `/admin/courses` (`CourseList`), `/admin/courses/new` (`NewCourse`), `/admin/courses/[courseId]` (`CourseEditor`, Program tab, with the `ModuleEditor` dialog and a new-lesson dialog), `/admin/courses/[courseId]/settings` (`CourseSettings`), `/admin/courses/[courseId]/lessons/[lessonId]` (`LessonEditor`, full screen);
    - drag and drop with `@dnd-kit/core` 6.3.1 and `@dnd-kit/sortable` 10.0.0 (MIT), plus ↑/↓ buttons on modules and lessons, moves announced to screen readers and saved one after another;
    - the panel search shows courses; the dashboard lists them and the setup list has "Utwórz pierwszy kurs"; the data export has `courses`; the panel has a snackbar provider;
    - course changes need the owner or an admin (`canManageOrganization`).
  - ADR 0023; CLAUDE.md lists `pnpm db:migration` and the migration rule; PLAN Phase 2 rewritten as 2.1–2.3.
- **Tests:**
  - `modules/courses/test`: `rules.test.ts`, `courses.test.ts`, `outline.test.ts` (40 cases: validation, copy, address uniqueness, list search and pages, publishing, the gate's refusal, moves, deletions, concurrent additions, NUL in search, isolation of all three tables).
  - `packages/platform/test`: `search.test.ts`, `migration-source.test.ts`, `usage-limits.test.ts` (read-only question, refusing gate); `packages/app/test/installed.test.ts`: no schema drift, and isolation of every installed entity with planted parents; `packages/config/test/floating-promises.test.ts`; `packages/testing` (`owner`); `packages/ui` (`DataList`, `Dialog`).
  - `apps/web/lib/course-forms.test.ts`, `search-links.test.ts`.
  - E2E: `apps/web/e2e/courses.spec.ts` (list, new course, program with keyboard and drag moves, module dialog and deletions, lesson editor, settings, publishing, panel search, dashboard, axe) and `e2e/fresh-install/onboarding.spec.ts` (empty course list, setup list); `dashboard-account.spec.ts` and `creator-shell.spec.ts` updated.

  Written first and seen failing, in RED commits, except the module's first implementation, which was written against its RED tests in one go.
  - Manual: `docs/test-cases/2.1-courses.md` TC-2.1-01 … 10.

- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical security findings.
  - **Fixed:**
    - "Zapisz moduł" could delete a module when a deletion choice was left behind; deleting is now its own button, and an empty module needs it too;
    - a lesson dragged into another module could be saved one place off;
    - moves were not announced, focus relied on timers, and a failed move did not stop the moves queued after it;
    - concurrent edits of a program could give two items the same position;
    - every platform member could change courses;
    - a failing hosted limit provider broke the course list (a read path, invariant 9); the "disabled" create link still worked; the list flickered while typing;
    - an unknown lesson release was saved as "at once"; a NUL in a search failed the page; the list took any page number;
    - `pnpm db:migration` left its test database behind after an error.
  - **Accepted (ADR 0023):** no composite `(tenant_id, id)` foreign keys; search without a trigram index and an export read course by course; typing a module's name before deleting it is a safeguard of the screen only.
- **Deviations:**
  - The list is a `DataList` without column headers, paged "Strona X z Y"; the limit texts leave out the hosted edition's plan name, billing link and archiving; day errors use Polish plurals ("1 dzień").
  - New copy not in the mockups: the create-module dialog, the empty program, the delete-lesson dialog, snackbars, the publishing refusal, move announcements.
  - The i18n and organization migrations were added to make the drift check hold for every module.
- **Follow-ups:**
  - 2.2: video and audio, attachments, `SettingsVideo`, the "Kurs wideo" template, the logo.
  - 2.3: enrolments (access duration, prerequisite, capacity, `CourseStudents`), release and completion applied, lesson content in the builder after 1.10 B3, the "Pierwszy kurs" onboarding step.
  - Course deletion and archiving once mocked up; filter chips on the list; per-member course roles with the team (Phase 7).
  - After merging: run `pnpm db:migrate` (new tables and renamed policies), then restart `pnpm dev`.

## 2026-12-04 — 2.2 Video and files

- **Item:** 2.2. Developer's decisions while planning (ADR 0025): one Bunny library per platform; Cloudflare Stream later; the installation's storage as the open-source default instead of the mockup's "OpenEduro (w planie)"; five Bunny fields instead of three; earlier videos stay at their provider when it changes; on a platform's deletion its files go, videos in the creator's own Bunny library stay there; a separate `ENCRYPTION_KEY`; SeaweedFS for local S3; Uppy for uploads; watch hours from Bunny's statistics.
- **Change:** PR (this branch, `feat/2.2-video-files`).
- **Built:**
  - `@openeduro/files` (`modules/files`): table `stored_file`; S3 storage (`createS3Storage`, `S3_*`); uploads straight from the browser with the size and type signed, single uploads copied once checked, multipart for videos with parts of a fixed size, joined from storage's list; the logo checked as a PNG or a safe SVG of at least 256×256 px; signed downloads as attachments; discarding with a background job (`files.file-discarded`); a platform's files deleted by prefix; `pnpm storage:setup` (bucket and CORS).
  - `@openeduro/video` (`modules/video`): tables `video_settings`, `video_account`, `video`; a provider adapter with the storage provider (the default) and Bunny Stream (signed TUS tickets, the signed player, webhooks verified with the read-only key and the state read back from the API, a video's state never moving back, watch hours from the statistics); Bunny keys sealed with `ENCRYPTION_KEY`, checked against Bunny before saving, asked again when they no longer open; another library refused while the saved one's videos are in lessons; background deletion (`video.video-discarded`); `BUNNY_STREAM_API_URL` for the e2e stub, on this machine only.
  - `@openeduro/courses`: a lesson's video, audio and files to download (`course_lesson_file`, at most 20), released when no lesson uses them (a course copy shares them) under a per-platform advisory lock; the "Kurs wideo" start; `deleteLesson`/`deleteModule` take the event bus; the export lists each lesson's media.
  - `@openeduro/organization`: the logo (`logoFileId`, `setLogo`).
  - `@openeduro/platform`: `createSecretBox`/`secretBoxFromEnv` (AES-256-GCM bound to a context).
  - `@openeduro/app`: the files and video modules installed; the deletion job deletes the platform's files first; `pnpm storage:setup`.
  - `apps/web`:
    - the lesson editor's video (five states, resumable upload, processing refreshed while open, preview), audio and files to download (mockup `LessonEditor`); `/admin/settings/video` (`SettingsVideo`); "Kurs wideo" in `NewCourse`; the logo in the onboarding brand step; `files` and `videos` in the data export;
    - `POST /api/webhooks/video/bunny/[tenantId]`; `lib/media.ts`; Uppy's TUS client (`@uppy/core` 6.3.2, `@uppy/tus` 6.0.1, MIT) for Bunny and the app's own part uploader for storage;
    - one database connection per bundle of the entities (route handlers are bundled apart from pages).
  - Infrastructure: SeaweedFS (`chrislusf/seaweedfs:4.56`, Apache-2.0) in docker compose and CI (through `scripts/ci/local.sh`), its own e2e bucket, a Bunny stub server for e2e (`extraServers` in the Playwright config), more heap for the type-aware lint.
  - ADR 0025; PLAN 2.2 ticked, "Video extras" added to Phase 7, the open item on Bunny libraries settled; CLAUDE.md lists `pnpm storage:setup`; `.env.example` has `ENCRYPTION_KEY` and `S3_*`.
- **Tests:**
  - `modules/files/test` (rules, image checks, uploads against SeaweedFS: signed sizes and types, multipart sizes and joins, link reuse, the logo, discarding, prefix deletion, isolation), `modules/video/test` (Bunny signatures, states and client against an in-memory fake; settings, both providers, webhooks, playback, discarding, watch hours, isolation), `modules/courses/test/media.test.ts` (media, releases, copies, the template, the lock), `modules/organization/test/logo.test.ts`, `packages/platform/test/secrets.test.ts`, `packages/app/test/platform-deletion.test.ts` (files deleted with the platform); the drift and generic isolation tests cover the new tables.
  - `apps/web/lib/media-forms.test.ts`, `course-forms.test.ts`.
  - E2E: `apps/web/e2e/media.spec.ts` (a stored video uploaded and played, replacing it, files to download and audio, refused files, the video template, the video settings with the Bunny stub, the webhook route), `e2e/fresh-install/onboarding.spec.ts` (the logo), `dashboard-account.spec.ts`.

  Written first and seen failing, in RED commits, except the screens, whose e2e was written with them.
  - Manual: `docs/test-cases/2.2-video-files.md` TC-2.2-01 … 08 (a real Bunny library: TC-2.2-04, 05).

- **Review** (`security-reviewer` and `typescript-reviewer` on the modules, `security-reviewer` and `react-reviewer` on the screens); no critical or high security findings.
  - **Fixed:**
    - a multipart upload could store more than it announced (and was counted for); parts now have a fixed, signed size and are joined only when they add up;
    - a single upload's link could replace a checked logo afterwards; uploads now land on their own key and are copied once checked; links live 15 minutes;
    - the SVG check missed namespaced scripts, animations and character references; file names kept direction overrides and could be cut inside a character; GCM accepted short tags;
    - a shared video or file could be discarded while another lesson attached it (no lock across courses);
    - changing the Bunny library re-pointed earlier videos at the new one; a late webhook could move a ready video back; keys that no longer opened locked the settings; the files module's errors reached video callers unmapped; a Bunny video created for a failed start was never deleted;
    - the webhook buffered a chunked body before its size check and told platforms without a library apart;
    - `BUNNY_STREAM_API_URL` would have sent creators' keys to any address in production;
    - the webhook route failed in production (entities of another bundle); `turbo.json` did not pass the storage settings to e2e;
    - the screens' review findings (uploads aborted, cancelled and guarded, focus after actions, announcements, retries, polling) — see the commits after the review.
  - **Accepted (ADR 0025):** unfinished uploads stay until a clean-up job exists; a closed tab means picking the same file again; a stored video's playback link lives 6 hours; Bunny's watch-time unit is checked by hand; Bunny videos do not count against the storage limit; members who are not owners or admins see the lesson editor's media and the video settings (they change nothing, as in 2.1).
- **Deviations:**
  - `SettingsVideo` without "OpenEduro (w planie)", the spending cap and Cloudflare; five Bunny fields; Bunny's refusals as an alert above the form; the webhook address to copy; the switching text says earlier videos keep playing.
  - `LessonEditor`: no captions line; a player and "Czas trwania" instead of the thumbnail; "Materiały do pobrania" as its own card (no content card yet); the processing hint says the state refreshes itself instead of a notification; a failed video names Bunny's error code only when it is known; resuming after a closed tab means picking the same file again.
  - "Kurs wideo" promises no quiz (quizzes come later).
  - `@uppy/aws-s3` is not used: its version 6 sends multipart requests to storage itself.
- **Follow-ups:**
  - 2.3: the student player (signed playback for students, watch hours of stored videos), files to download for students, the logo on the platform's pages.
  - Phase 7 "Video extras": Cloudflare Stream, captions, moving videos to another provider, cleaning up unfinished uploads.
  - After merging: add `ENCRYPTION_KEY` and the `S3_*` settings from `.env.example` to `.env`, run `pnpm install`, `pnpm db:migrate` (new tables and columns) and `pnpm storage:setup`, then restart `pnpm dev` (it starts SeaweedFS).

## 2026-12-04 — 2.1 Courses: the address follows the name

- **Item:** 2.1, mockup `NewCourse`. Developer's request: the course address fills itself from the course name as a slug.
- **Change:** PR (this branch, `feat/2.1-course-slug-from-title`).
- **Built:**
  - `@openeduro/courses`: `courseSlug(title)` in `rules.ts`, built on `searchKey` (lowercase, no diacritics, `ł` → `l`), every run of other characters as one dash, cut to 80 characters; the result always matches `COURSE_SLUG` or is empty.
  - `apps/web`: `newCourseTitle()` in `lib/course-forms.ts`; on `/admin/courses/new` the address follows the name while it is empty or still the one built from the name, and stays once the creator types another; an address error from the server goes when the followed address changes. Only the new course form: the course settings keep their address, so a published course keeps its links.
- **Tests:**
  - `modules/courses/test/rules.test.ts` (`courseSlug`: Polish letters, punctuation, no letters, the cut), `apps/web/lib/course-forms.test.ts` (`newCourseTitle`). Written first and seen failing.
  - E2E: `apps/web/e2e/courses.spec.ts`, "a new course: the address follows the name until the creator types one" (saved with the built address, a taken address cleared by a new name, a typed address kept, an emptied one following again).
  - Manual: TC-2.1-11 in `docs/test-cases/2.1-courses.md`.
- **Deviations:** none.
- **Follow-ups:** none.

## 2026-12-04 — 2.3a Student access

- **Item:** 2.3a (PLAN 2.3 split into 2.3a access, 2.3b learning and 2.3c lesson content and onboarding; ADR 0028). Developer's decisions while planning: students are members of the platform with the role `student`, one account per person across platforms; sign-in by a link from the email (students without two-step verification only) or a password; host-only sessions on each platform's address, the app's address serving the installation's only platform; routes under `/learn`; access settings in the courses module, enrolments in a new module; basic comments in 2.3b; students in the panel search, the CSV import and `Students` in Phase 3; plain-text emails through a new email package.
- **Change:** PR (this branch, `feat/2.3a-student-access`).
- **Built:**
  - `@openeduro/email` (new): the email sender, moved from `@openeduro/auth`, with the sender's name.
  - `@openeduro/auth`: the role `student` (no permissions; refused on Better Auth's organization endpoints wherever the person only learns); the magic link plugin (15 minutes, single use, hashed, no sign-up, at most 3 per address in 15 minutes, checked again when opened, prepared in the background); a dynamic base URL with `PLATFORM_DOMAIN` (`<address>.<PLATFORM_DOMAIN>`); changes refused from another address's origin; `platformOfHost`, `studentAreaOrigin`, `ensureStudent`, `memberRole`, `studentsOf`, `sendStudentWelcome`; the platform's name on a student's sign-in, welcome, reset and confirmation emails; sessions start on a platform the person runs.
  - `@openeduro/courses`: access duration, prerequisite course (no cycles, under a lock) and capacity (migration `Migration20261204105533CourseAccess`).
  - `@openeduro/enrolments` (new): tables `enrolment` and `student_activity` (migration `Migration20261204110148EnrolmentsInit`); enrolling with capacity under a lock, student lists with statuses, access, monthly active students, the export; event `enrolments.student-enrolled`.
  - `@openeduro/app`: `addStudentToCourse` and the welcome email job (`student-welcome`); a demo student (`tomasz@example.com`) in the seed.
  - `apps/web`:
    - the student area under `/learn` on the platform's address (`lib/student-platform.ts` maps a host to its platform): `StudentLogin` (link or password), the platform's own password reset, a basic `StudentHome` (courses without progress), the closed platform page, the "no access" page, `noindex`; the platform's brand colour with AA contrast in light and dark modes;
    - `CourseStudents` (tab "Kursanci"): search, status chips, pages, the add-student dialog, CSV export;
    - the "Dostęp" section of `CourseSettings`; `enrolments` with students' names and emails in the data export; students are sent from the panel to their student area.
  - Infrastructure: e2e runs with `PLATFORM_DOMAIN=localhost:3100` (student areas on `*.localhost`) and a worker beside the main e2e server (`workerCommand`).
  - ADR 0028; PLAN 2.3 split, 2.3a ticked; `.env.example` explains `PLATFORM_DOMAIN`.
- **Tests:**
  - `packages/auth/test/students.test.ts` (platforms by address, students, organization endpoints, links and their limits, 2FA and roles at the link's use, redirects, cross-origin changes, welcome, reset, confirmation), `env.test.ts`, the ADR 0016 plugin guard; `packages/email`; `modules/courses` (access settings, cycles, lock), `modules/enrolments` (enrolment, capacity race, statuses, lists, activity, isolation); `packages/app/test/students.test.ts`, `seed.test.ts`; `apps/web/lib` (`brand`, `student-forms`, `course-forms`, `auth-forms`).
  - E2E: `apps/web/e2e/students.spec.ts` (adding students and the welcome email, the link and password sign-in, the reset, the panel refused to students, the list, its search and CSV, access settings, capacity, `noindex`), `courses.spec.ts` (the tab), `fresh-install` (the closed student area).
  - Manual: `docs/test-cases/2.3a-student-access.md` TC-2.3a-01 … 08.
- **Review** (`security-reviewer` on the backend and the screens, `react-reviewer`); one high finding, fixed.
  - **Fixed:** a student could read the platform's member list through an organization address next to a foreign id; changes from another platform's address were trusted; `ensureStudent` took any text as an address; adding a student told whether the account existed; the link limit could be passed by simultaneous requests; the link request's timing told whether an address had an account; a failed welcome could store the recipient in the job; an unconfirmed student's confirmation email was OpenEduro's; a used welcome link ended without the sign-in page; screen findings (focus after dialogs and pages, a dialog closed during a save, stale notices, the closed check for every student page).
  - **Accepted (ADR 0028):** a refused enrolment can leave a student without a course; in a hosted edition a creator sees the name of an existing account they add; anyone can use up an address's three links in 15 minutes; a sibling platform address could set a domain cookie (no creator scripts yet; production cookies are `__Secure-`); creator pages also answer on platform addresses.
- **Deviations:**
  - `StudentLogin`: "Ten sam, na który dostałeś dostęp do kursu." instead of the purchase hint; no "Zobacz kursy" (Phase 3).
  - `StudentHome`: no search, notifications, sidebar, "Kontynuuj" or "Do zrobienia"; cards without links or progress until 2.3b; an account menu with "Wyloguj".
  - `CourseStudents`: 20 rows per page; an extra "Dostęp wygasł" chip; a message for a status nobody has; no student count in the header; names link nowhere until `StudentDetail`.
  - A new student's account is named after the address until they change it (`StudentAccount`, Phase 3).
- **Follow-ups:**
  - 2.3b: links from the home cards, `StudentCourse`, `Lesson`, progress, comments; 2.3c: lesson content, the onboarding step.
  - The pages module adds the platform-host rewrite to its public pages on top of `lib/student-platform.ts` (agreed with its session); a student-branded sign-up and `StudentAccount` (Phase 3).
  - After merging: run `pnpm install` and `pnpm db:migrate` (new tables, columns and the auth role); set `PLATFORM_DOMAIN` (with wildcard DNS) to serve student areas on subdomains.

## 2026-12-04 — 2.2 Video and files: the database connection follows a hot reload

- **Item:** 2.2 (the per-bundle database connection). Found while checking PLAN 4's new page dialog in `pnpm dev`: after a file of `modules/pages` changed, "Strony" failed with `Cannot read properties of undefined (reading 'filter')` in `listPages` until the dev server restarted. A hot reload makes new objects of that module's entities only, and `getOrm` told the copies of the entities apart by the first one, so it kept an ORM that did not know the new `Page`.
- **Change:** PR (this branch, `fix/dev-orm-cache`).
- **Built:** `apps/web/lib/orm-cache.ts`, `ormFor()`: one ORM per copy of the entities, told apart by every entity; a failed attempt is still forgotten. `lib/db.ts` uses it. Route handlers keep their own ORM, as before.
- **Tests:**
  - `apps/web/lib/orm-cache.test.ts`: the same objects reuse their ORM, a new object of any entity opens another, the copies of route handlers and pages each keep theirs, a failed attempt is retried. Written first and seen failing.
  - No e2e: e2e runs `next start`, which has no hot reload. Checked by hand on a `next dev` server: after a change to `modules/pages/src/rules.ts` "Strony" loads, and it failed with the previous `getOrm`.
  - Manual: TC-2.2-09 in `docs/test-cases/2.2-video-files.md`.
- **Deviations:** none.
- **Follow-ups:** in development each hot reload of a module's entities opens one more connection pool, as a reload of the first module already did; a restart closes them.

## 2026-12-04 — 2.3b Learning

- **Item:** 2.3b (ADR 0029). Developer's decisions while planning: comments in a module of their own; a lesson with the "90%" rule completes by watching only (no button), a lesson with the "Ukończ" rule by its button; a course is completed when every lesson of its current program is; the email when a lesson opens is left for later; the phase's end-to-end test plays a WebM from storage.
- **Change:** PR (this branch, `feat/2.3b-student-learning`).
- **Built:**
  - `@openeduro/enrolments`: table `lesson_progress` (migration `Migration20261204141826LessonProgress`); release dates in the platform's time zone (`lessonOpensOn`), `lessonAvailability`, `courseProgress`, `recordWatch` (at most 30 seconds per report, within the real time since the previous one at up to 2×, the length from the video module), `completeLesson`/`uncompleteLesson`; completion from the current program; real progress in the creator's student list and the export.
  - `@openeduro/video`: table `video_watch` (migration `Migration20261204142145VideoWatch`), `recordStoragePlayback`; `watchHours` adds videos played from storage.
  - `@openeduro/comments` (new): table `lesson_comment` (migration `Migration20261204142338CommentsInit`), adding, listing with a `(createdAt, id)` cursor, deleting (author or the platform's owners and admins), export.
  - `apps/web`: `StudentHome` with "Kontynuuj" and progress, `StudentCourse` (`/learn/courses/<address>`), `Lesson` (`/learn/courses/<address>/lessons/<id>`) with the player (storage `<video>` or Bunny's embedded player through our own player.js messages), resume, reports, files, audio, the completion button, the module's program, release, no-access and prerequisite states, comments; the creator's preview from the lesson editor ("Podgląd"); the mobile layout with "Kursy" and "Konto"; watch hours for storage-only platforms; `comments` in the data export. The student area's paths stay reserved for the pages module's routing (ADR 0027).
  - ADR 0029; PLAN 2.3b ticked.
- **Tests:**
  - `modules/enrolments/test` (release dates, availability, progress, watching within real time and at 2×, bursts, completion and its change when lessons are added, the row lock), `modules/video/test` (storage watch time), `modules/comments/test` (rules, permissions, paging ties, isolation); `apps/web/lib` (`player-js`, `site-routing`, learning helpers).
  - E2E: `e2e/learning.spec.ts` (the course page, the button lesson, drip, prerequisite, comments and the creator's preview, resume, mobile) and the phase's journey in `e2e/media.spec.ts` (a course with a video lesson, a student added by hand, the video watched to the end, progress at 100% on the lesson, the course, the home and the creator's student list).
  - Manual: `docs/test-cases/2.3b-learning.md` TC-2.3b-01 … 08.
- **Review** (`typescript-reviewer` on the backend; `security-reviewer` and `react-reviewer` on the screens): watch reports could complete a lesson without watching (bounded by real time now); storage watch time counted unchecked seconds; comment paging skipped ties; a course stayed completed after a new lesson; no limit on comments (now 5 a minute) or on reports (saved at most every 5 s); the last report was lost when the page closed (now a beacon to `/learn/api/watch`) or on a network error (given back to the player); the module's program said nothing to screen readers; progress was not announced; focus after "Pokaż starsze"; an author without access could not delete their comment.
- **Deviations:**
  - No creator name on the cards and the hero; the "Kontynuuj" card appears after the first activity, with a box in the brand colour instead of a thumbnail; the mobile header keeps the platform's name.
  - "‹ Poprzednia" / "Następna ›" go to neighbouring lessons even when locked (the lesson explains why); a "90%" lesson shows "Obejrzano X%" and "✓ Ukończona" instead of the button; the comment field is a text area; new copy for the preview banner, an empty comment list and a course without access.
  - player.js is a few messages of our own: the npm package is unmaintained and its licence is not one the licence check knows.
- **Follow-ups:**
  - 2.3c: lesson content in the builder, rendered under "O lekcji"; the "Pierwszy kurs" onboarding step.
  - A lookup of a course by its address in the courses module (the student pages page through the list); `lastActivityAt` in `studentCourses`; progress and comments of deleted lessons are left behind; the creator's student list refreshes a student's completion at their next step.
  - After merging: run `pnpm db:migrate` (new tables).

## 2026-12-07 — 2.3c Lesson content and onboarding

- **Item:** 2.3c (ADR 0031). Developer's decisions while planning: lessons share the page builder and `@openeduro/page-document` with pages (after weighing a copy of the builder); all plan recommendations approved (content live on save with autosave and a revision conflict, a full-screen editor, all blocks, publishing refused while a text lesson is empty, private lesson images behind an access check, content under "O lekcji", onboarding with a video or an empty course).
- **Change:** PR (this branch, `feat/2.3c-lesson-content`).
- **Built:**
  - `@openeduro/courses`: lesson content (columns `content`, `content_css`, `content_revision`, `content_saved_at`) and table `course_lesson_image` (migration `Migration20261207080949LessonContent`); `saveLessonContent` (revision, the lessons' block list, headings from h2, search engine root fields dropped, CSS compiled at save), `getLessonContent`, `attachLessonImage`, `isLessonImage`; publishing refuses `empty-text-lessons` (a lesson has content once a block shows something); copy, export and deletion carry content and images; media changes lock the platform's media before a lesson; `freeCourseSlug` (one at a time per platform); the module's first messages (PL, EN).
  - `@openeduro/files`: purpose `lesson-image`, never served by `/media`.
  - `@openeduro/app`: `createFirstCourse`, `lessonImageUrl` (signed for 5 minutes).
  - `apps/web`:
    - the builder's opt-in `variant: 'page' | 'lesson'` (root fields, `div.oe-page`, headings, block list, wording, heading outline; pages unchanged);
    - the full-screen content editor `/admin/courses/<id>/lessons/<id>/content` (autosave by revision, the conflict dialog, flush on leaving, "Wyjść bez zapisu?" after a refusal, the lesson's own images);
    - the "Treść" card in the lesson editor;
    - the publish refusal with links to the lessons to fill;
    - "O lekcji" on the student's lesson page (contained, the header above it, heading sizes below the title);
    - `/learn/media/<lesson>/<file>`;
    - the onboarding step "Pierwszy kurs" after "Płatności", with "Otwórz kurs" on "Gotowe".
  - ADR 0031; PLAN 2.3c ticked.
- **Tests:**
  - `modules/courses/test` (content, the document check, revisions, images, publishing, copy, export, deletion races, the course address), `modules/files/test` (the purpose stays off `/media`), `packages/app/test` (first course incl. two at once, lesson image access per viewer and isolation), `apps/web` unit tests (builder variant, outline, wording, course forms, onboarding forms, autosave choices). Written first and seen failing.
  - E2E: `e2e/lesson-content.spec.ts` (refusal, editor, images, autosave, conflict, Back, student view, image access, axe); `e2e/learning.spec.ts` gives its text lessons content first; `e2e/fresh-install/onboarding.spec.ts` (the step skipped with its errors, a video course created from a second tab and opened). The phase's "Done when" stays with `e2e/media.spec.ts` (2.3b).
  - Manual: `docs/test-cases/2.3c-lesson-content.md` TC-2.3c-01 … 10.
- **Review** (`security-reviewer`, `typescript-reviewer`, `react-reviewer`):
  - Fixed:
    - two first courses at once failed on the same address;
    - attaching an image while its lesson was deleted could deadlock or leave the image ownerless;
    - an empty container passed as content;
    - the conflict dialog's X did nothing;
    - the "saved ago" text differed between server and browser;
    - changes were lost on Back or typing during the close;
    - saves were not announced;
    - page wording and h1 checks showed in the lesson editor;
    - the content's headings were larger than the lesson title;
    - focus rings were clipped;
    - the publish refusal named lessons twice;
    - the onboarding step after creating its course.
  - Left: see follow-ups.
- **Deviations:**
  - The mockup's "Treść lekcji" field (20,000 characters) is the full-screen builder instead (PLAN). The onboarding step offers only "Kurs wideo" and "Pusty kurs".
  - "Edytuj treść" does not warn about unsaved changes in the lesson form: the form has no such guard yet.
- **Follow-ups:**
  - Rate limits for `/learn/media` and the content autosave (the public `/media` has none either).
  - A job that removes uploads never completed (all purposes).
  - Publishing reads whole documents to find empty text lessons; a later save can empty a text lesson of a published course again.
  - The style panel shows the base heading size (32px) for lessons; the pages editor could use the shared `lib/builder-autosave.ts`.
  - After merging: run `pnpm db:migrate` (new columns and table) and restart the worker and web (new file purpose).
