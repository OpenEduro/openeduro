# 0021 — Job queue maintenance by the application role

- **Status:** Accepted. Replaces two sentences of [ADR 0010](0010-module-registry-and-events.md): that pg-boss maintenance is off at runtime, and that the application role may only read `queue`.
- **Date:** 2026-12-03

## Context

ADR 0010 left pg-boss maintenance off and asked for it, with short retention, before the first module with `job` listeners ships. Those listeners shipped in 1.7b (platform deletion and owner notices). Without maintenance:

- a job whose worker stops while running it (a crash, a killed container) stays `active` for ever and is never retried;
- finished jobs are never deleted, so the `pgboss` schema, which has no tenant RLS, keeps every tenant's job history.

pg-boss 12 does both in its supervisor (`supervise()`): the monitor fails or retries jobs past their expiry, and the maintenance deletes finished and stale jobs. A pass also writes `pgboss.queue` (its claims on the next pass and cached counters), deletes rows of `job_dependency` and, by default, rebuilds indexes (DDL) and keeps warning and queue statistics tables. The application role may only read `queue` (ADR 0010) and has no DDL rights, so someone has to get more rights.

## Decision

- **The worker runs the maintenance, as the application role.** It calls pg-boss's `supervise()` itself, when it starts and then every 30 seconds, one pass at a time; the event bus in `apps/web` does not maintain. pg-boss's own `supervise` option stays off in every instance: besides the maintenance timer it starts a flow poll (job dependencies, which the app does not use) that writes `pgboss.version`, a control table the role must not write. The first pass runs in the background, so a job whose expiry passed while no worker ran is retried at once, and a long first pass (e.g. a backlog of old jobs to delete) never delays the jobs. A job lost to a crash is therefore retried at the latest about 15 minutes after it started. Several workers are safe: pg-boss claims each queue's pass on its `queue` row, so a pass less than a minute after the last one does nothing. Maintenance is housekeeping: a failed pass (e.g. before `pnpm db:migrate` granted it) is logged, and the worker still runs jobs.
- **Least privilege.** On every migrate the application role additionally gets:
  - `UPDATE` on the columns of `queue` that a pass writes: its claims (`monitor_claim_on`, `monitor_on`, `maintain_on`) and cached counters (`*_count`, `retained_on`, `ready_history`, `singletons_active`). Never a queue's settings (retry, expiry, retention, dead letter, pause, policy), never `INSERT` or `DELETE` on `queue`;
  - `SELECT` and `DELETE` on `job_dependency`.

  Everything that would need more is off in every pg-boss instance of the app: index rebuilds (`reindex`), the `warning` and `queue_stats` tables, and the vacuum checks. pg-boss's warnings (slow query, backlog, paused queue) are logged by their message only, since their data holds SQL values. `bam`, `version`, `schedule` and `subscription` stay read-only or closed, as in ADR 0010.

- **Retention, the same for every queue** (`JOB_RETENTION` in `@openeduro/platform`), set by `pnpm db:migrate` on new queues and on queues created earlier:
  - an active job expires 15 minutes after it started and is retried (or failed after its last retry);
  - a completed, failed or cancelled job is deleted a day after it finished;
  - a job still waiting is deleted 14 days after it may start (a job delayed with `startAfter`, like a deletion due in 30 days, counts from then).

  A job copies these values when it is queued: jobs queued before a migrate keep the retention they were created with.

- **Failed attempts are logged** by the worker with the queue and job id and the error's class and code (e.g. a PostgreSQL SQLSTATE), never the payload or the error's message (they can quote personal data), and rethrown for pg-boss to retry.
- **Intervals:** the monitor runs every minute, the deletion every hour.

## Alternatives considered

- **A separate `openeduro_jobs` role that owns the `pgboss` schema** and runs the maintenance with its own login: contains a compromised worker to the job queue, but adds a secret and a connection string that every self-hosted installation must set, and a more involved migrate.
- **The owner (`DATABASE_ADMIN_URL`) runs the maintenance in the worker:** the simplest, but the always-running worker would hold the owner's credentials, against invariant 3 (the owner connection is for migrations only).
- **Our own SQL for expiry and deletion as the application role:** no new grants, but it re-implements pg-boss internals and would break silently on an upgrade.

## Consequences

- A pg-boss upgrade that writes another `queue` column makes the maintenance fail with `permission denied`, and one that renames or drops a listed column makes `pnpm db:migrate` fail on the grant. The platform tests migrate and run a pass as the application role, so either upgrade fails CI until the grant list (`packages/platform/src/migrate.ts`) is updated. The same holds if a pg-boss upgrade moves maintenance writes elsewhere.
- The retention belongs to the code: `pnpm db:migrate` sets it again on every queue, so a manual change to a queue is undone by the next migrate.
- Code that runs arbitrary SQL as the application role can now also rewrite the queue list's counters and claims, e.g. move a claim into the future to stop a queue's maintenance. It could already read, rewrite and delete every job (ADR 0010's accepted risk), so this adds no access to tenant data.
- Indexes of the job table are not rebuilt; at the expected size, PostgreSQL's autovacuum is enough. Revisit with the load test before the public launch (PLAN Phase 7).
- Finished jobs are gone after a day, failed ones and their error output included: after that, the worker's log (queue, job id, error class and code) is what remains of a failure. A queue that needs more (e.g. a dead-letter queue for the platform deletion) gets it with a per-listener setting when needed.
- A job waiting more than 14 days past its start (e.g. the worker was down that long) is deleted without running.
- An expiry of 15 minutes also applies to a handler that is still running: it is retried in parallel. Handlers are idempotent (ADR 0010); a long-running one needs a per-listener expiry first.
- After upgrading, `pnpm db:migrate` must run once, so existing queues get the retention and the role its grants.
