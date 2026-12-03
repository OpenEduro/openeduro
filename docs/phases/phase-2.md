# Phase 2 — Courses and video: development log

What was actually built in Phase 2 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-03 — Job queue maintenance

- **Item:** Phase 2, "Job queue maintenance" (asked for by ADR 0010 before the first module with `job` listeners; those shipped in 1.7b). Developer's decisions while planning: the worker does the maintenance as the application role (not a separate role, not the owner), finished jobs are kept a day.
- **Change:** PR (this branch, `feat/2-job-queue-maintenance`).
- **Built:**
  - `@openeduro/platform`:
    - `startJobQueue(url, { maintenance })`: with `maintenance`, pg-boss's supervisor expires stuck jobs (monitor every minute) and deletes old ones (every hour). Index rebuilds, the warning and queue statistics tables and the vacuum checks are off in every instance, since they need rights the role does not have;
    - `startWorker` turns it on and runs one pass before fetching jobs, so jobs a stopped worker left active are retried right after a restart; the event bus in `apps/web` does not maintain;
    - `JOB_RETENTION`: active jobs expire after 15 minutes, finished (completed, failed, cancelled) jobs are deleted after a day, waiting jobs after 14 days from when they may start;
    - `pnpm db:migrate` creates queues with that retention and updates queues created earlier; the application role also gets `UPDATE` on the queue list's claim and counter columns and `SELECT`, `DELETE` on `job_dependency`, never on a queue's settings.
  - ADR 0021; ADR 0010's status points to it. PLAN: the item is ticked; so is the Phase 0 ECC rules item, done in `f62e194` but never ticked.
- **Tests:**
  - `packages/platform/test/job-maintenance.test.ts`: new and older queues get the retention; a pass as the application role retries a job active past its expiry and leaves a running one alone; the worker does so as soon as it starts; completed, failed and cancelled jobs older than a day are deleted, newer ones stay.
  - `packages/platform/test/rls-coverage.test.ts`: the application role may update the queue list's claims and counters but none of a queue's settings, may not insert or delete queues, and may delete dependency rows.

  All were written first and seen failing (`permission denied for table queue`, pg-boss's default retention, the worker leaving the job active).
  - E2E: nothing changes in the browser. The whole Playwright suite runs with the worker's maintenance on.
  - Manual: `docs/test-cases/2.0-job-queue-maintenance.md` TC-2.0-01 … 03.

- **Deviations:** the worker runs a first pass when it starts (not in the plan): pg-boss's timer runs its first pass only after an interval.
- **Follow-ups:**
  - Index rebuilds stay off; check the job table's bloat in the Phase 7 load test (ADR 0021).
  - A per-listener retention or expiry (e.g. a long-running job) when the first module needs it.
  - After merging: run `pnpm db:migrate` once, so existing queues get the retention and the role its grants.
