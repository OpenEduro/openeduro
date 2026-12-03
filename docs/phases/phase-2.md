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
