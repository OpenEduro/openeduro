# 0010 — Module registry and events

- **Status:** Accepted; runtime maintenance and the `queue` grants superseded by [0021](0021-job-queue-maintenance.md)
- **Date:** 2026-12-02

## Context

ADR 0001 splits business logic into modules with public contracts and internal events; ADR 0005 fixes `defineModule` as the registration pattern. Modules need a way to react to each other's events either atomically (grant access in the same transaction as the payment) or in the background with retries (send an email, call a mailing provider), without ever losing an event or running one twice for a rolled-back change. Jobs must respect tenancy (ADR 0002, 0008).

## Decision

**`@openeduro/platform`** holds the module framework and the list of installed open-source modules. A hosted edition builds its own list with the same API (ADR 0004).

**`defineModule`** registers, for now: `id`, `version`, `dependsOn`, MikroORM `entities` and `migrations`, `emits`, `listens` and default i18n `messages` (PL/EN). Routes, admin pages, settings and permissions are added when their first consumers exist (app shell, settings screens, public API), so the API is not frozen before it is needed.

**Registry.** `createRegistry()` validates the installed modules and orders them by dependency:

- module ids are unique, and every dependency is installed;
- there are no cycles;
- event and migration names are unique;
- a module only listens to its own events or to events of modules it depends on.

Module migrations run after the core migrations, in dependency order.

**Events.**

- `defineEvent('module.event-name', zodSchema)`: event names start with the emitting module's id, and payloads are validated with zod on emit and again when a job runs.
- `bus.emit({ em, tenantId }, event, payload)` only works inside `withTenant()`, refuses a `tenantId` that is not the transaction's tenant, and refuses an event object that is not the registered definition (a copy with the same name). Each listener chooses its delivery:
  - `sync`: runs in the emitting transaction and commits or rolls back with it;
  - `job`: a pg-boss job is inserted **in the emitting transaction** (outbox), so it exists only if the change commits. The worker runs it later inside `withTenant(tenantId)` with retries (default 3, exponential backoff). One queue per listener: `<listening module>/<event name>`.

**Job queue.**

- pg-boss lives in its own `pgboss` schema, exempt from tenant RLS like `auth`. Job payloads always carry the tenant id.
- The owner installs and upgrades the schema and creates every queue in `pnpm db:migrate`. At runtime pg-boss never creates or migrates anything, and maintenance and scheduling are off.
- **Least privilege.** On every migrate the application role is reset to: read, write and delete on the job tables (`job` and its partitions) and worker `instance` rows; read-only on `queue` and `version`; nothing else. It must never write pg-boss's control tables: `bam` holds SQL that the owner's pg-boss executes on the next migrate, so write access there would turn any SQL injection into owner rights. A test asserts this.
- **Payloads carry ids only**, never personal data, and handlers re-read what they need under RLS. A job that fails validation is logged (queue and job id only) and dropped instead of retried.

**Migrations.** `pnpm db:migrate` is one command:

1. core and module migrations;
2. the Better Auth tables;
3. the pg-boss schema and queues;
4. the application role's login.

**RLS coverage.** `expectRlsCoverage()` (`@openeduro/testing`) fails when, outside the `auth` and `pgboss` schemas, the application role can reach (by table or column privilege) a view, a materialized or foreign table, a table without forced RLS, a table whose policies do not check `app.tenant_id`, or can TRUNCATE a table (TRUNCATE bypasses RLS). The platform test suite runs it against the installed modules.

## Alternatives considered

- **An in-memory event emitter only:** no retries, and background work is lost when the process stops.
- **Sending jobs after commit:** a crash between the commit and the send loses the event; inside the transaction it cannot be lost or sent for a rolled-back change.
- **A separate outbox table relayed to pg-boss:** a second moving part, and the relay would have to read across tenants. pg-boss can insert on the caller's transaction directly.
- **Letting pg-boss migrate itself at runtime:** the application role would need DDL rights.
- **Redis-based queues:** no Redis in the MVP (ADR 0003).

## Consequences

- Every module that writes data emits its events inside `withTenant()`. Listeners must be idempotent, because jobs are delivered at least once.
- Cross-tenant jobs (maintenance, digests) are not supported by this design; they need their own ADR.
- **Accepted risk (developer's decision):** `pgboss` has no tenant RLS, so code that runs arbitrary SQL as the application role could read every tenant's queued jobs or rewrite a job's tenant id. Ids-only payloads limit what can be read; signing jobs or a separate worker role were offered and declined for now.
- pg-boss maintenance (expiring stuck jobs, deleting finished ones) is off. It must be on, with short retention, before the first module with job listeners ships (a PLAN item in Phase 2).
- Real modules will generate their migrations from their entities; the tooling for that arrives with the first module (Phase 2).
