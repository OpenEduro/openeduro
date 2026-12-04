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
