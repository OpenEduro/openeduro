# 0021 — Job queue maintenance by the application role

- **Status:** Accepted. Replaces two sentences of [ADR 0010](0010-module-registry-and-events.md): that pg-boss maintenance is off at runtime, and that the application role may only read `queue`.
- **Date:** 2026-12-03

## Context

ADR 0010 left pg-boss maintenance off and asked for it, with short retention, before the first module with `job` listeners ships. Those listeners shipped in 1.7b (platform deletion and owner notices). Without maintenance:

- a job whose worker stops while running it (a crash, a killed container) stays `active` for ever and is never retried;
- finished jobs are never deleted, so the `pgboss` schema, which has no tenant RLS, keeps every tenant's job history.

pg-boss 12 does both in its supervisor (`supervise()`): the monitor fails or retries jobs past their expiry, and the maintenance deletes finished and stale jobs. A pass also writes `pgboss.queue` (its claims on the next pass and cached counters), deletes rows of `job_dependency` and, by default, rebuilds indexes (DDL) and keeps warning and queue statistics tables. The application role may only read `queue` (ADR 0010) and has no DDL rights, so someone has to get more rights.

## Decision

- **The worker runs the maintenance, as the application role.** `startJobQueue(url, { maintenance: true })` turns the supervisor on; only `apps/worker` does, the event bus in `apps/web` does not. The worker runs one pass before it fetches any job, so jobs left active by a stopped worker are retried right after a restart, then passes on pg-boss's timers. Several workers are safe: pg-boss claims each queue's pass on its `queue` row.
- **Least privilege.** On every migrate the application role additionally gets:
  - `UPDATE` on the columns of `queue` that a pass writes: its claims (`monitor_claim_on`, `monitor_on`, `maintain_on`) and cached counters (`*_count`, `retained_on`, `ready_history`, `singletons_active`). Never a queue's settings (retry, expiry, retention, dead letter, pause, policy), never `INSERT` or `DELETE` on `queue`;
  - `SELECT` and `DELETE` on `job_dependency`.

  Everything that would need more is off in every pg-boss instance of the app: index rebuilds (`reindex`), the `warning` and `queue_stats` tables, and the vacuum checks. `bam`, `version`, `schedule` and `subscription` stay read-only or closed, as in ADR 0010.

- **Retention, the same for every queue** (`JOB_RETENTION` in `@openeduro/platform`), set by `pnpm db:migrate` on new queues and on queues created earlier:
  - an active job expires 15 minutes after it started and is retried (or failed after its last retry);
  - a completed, failed or cancelled job is deleted a day after it finished;
  - a job still waiting is deleted 14 days after it may start (a job delayed with `startAfter`, like a deletion due in 30 days, counts from then).
- **Intervals:** the monitor runs every minute, the deletion every hour.

## Alternatives considered

- **A separate `openeduro_jobs` role that owns the `pgboss` schema** and runs the maintenance with its own login: contains a compromised worker to the job queue, but adds a secret and a connection string that every self-hosted installation must set, and a more involved migrate.
- **The owner (`DATABASE_ADMIN_URL`) runs the maintenance in the worker:** the simplest, but the always-running worker would hold the owner's credentials, against invariant 3 (the owner connection is for migrations only).
- **Our own SQL for expiry and deletion as the application role:** no new grants, but it re-implements pg-boss internals and would break silently on an upgrade.

## Consequences

- A pg-boss upgrade that writes another `queue` column makes the maintenance fail with `permission denied`; the platform tests run a pass as the application role, so the upgrade fails CI until the column is added to the grant list (`packages/platform/src/migrate.ts`).
- Code that runs arbitrary SQL as the application role can now also rewrite the queue list's counters and claims. It could already read, rewrite and delete every job (ADR 0010's accepted risk), so this adds no access to tenant data.
- Indexes of the job table are not rebuilt; at the expected size, PostgreSQL's autovacuum is enough. Revisit with the load test before the public launch (PLAN Phase 7).
- Finished jobs are gone after a day, failed ones and their error output included: a failure has to be looked into within that day.
- After upgrading, `pnpm db:migrate` must run once, so existing queues get the retention and the role its grants.
