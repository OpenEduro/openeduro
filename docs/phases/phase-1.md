# Phase 1 — Foundation: development log

What was actually built in Phase 1 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-02 — 1.1 Database and tenancy

- **Item:** 1.1 Database and tenancy.
- **Change:** PR #6.
- **Built:**
  - `packages/db`: MikroORM 7.2 (PostgreSQL) with `createOrm`, `connectApp` (refuses superuser/BYPASSRLS connections), `tenantProperties` + `tenantScoped` (`tenant_id` + a default `tenant` filter compiled into a forced RLS policy; the filter fails closed without a tenant id), `withTenant` (UUID check, no inherited request context, transaction-local `set_config('app.tenant_id', …, true)`), `migrate` and the `pnpm db:migrate` CLI.
  - Two connections: the app logs in as `openeduro_app` (`DATABASE_URL`); migrations run as the owner (`DATABASE_ADMIN_URL`) and then give the app role its login and password.
  - Core migration `Migration20261202000000AppRole`: role `openeduro_app` (no superuser, no BYPASSRLS; an unsafe pre-existing role is refused) with default privileges on future tables.
  - `packages/testing`: `createTestDatabase()` (unique database per test file, owner for schema, app role for queries, cleaned up on failure) and `expectTenantIsolation()` (list, raw read, update, delete, plant and hand-over checks; only an actual RLS violation counts).
  - `local.sh` starts Postgres before tests; Postgres is published on 127.0.0.1 only; CI and `turbo.json` pass the database variables.
  - ADR 0008 "Tenant context and database roles"; `CLAUDE.md` invariant 3 names the helpers and the two connections.
- **Tests:** `packages/testing/test/tenant-isolation.test.ts` (18 cases) and `migrate.test.ts` (4 cases), written first and seen failing. Mutation checks: removing the RLS policy or the role switch (first design) made 5 tests fail; with the helper's list and raw-read checks removed, its update check still reports the leak. Manual: `docs/test-cases/1.1-db-tenancy.md` TC-1.1-01 … 04, TC-1.1-03 run against the dev database. No e2e: nothing a browser can observe.
- **Reviews:** `typescript-reviewer` and `security-reviewer` agents. Fixed: a vacuous update check and an "any error counts" insert check in the helper, missing cleanup on setup failure, a race when parallel test files create the role, the filter not failing closed on empty params, request-context inheritance, `.env` errors being swallowed, Postgres listening on all interfaces; after a re-review: stricter role attribute checks (CREATEROLE, CREATEDB, REPLICATION, memberships), RLS-only error matching, and a retry for concurrent `ALTER ROLE` (a new test reproduced "tuple concurrently updated" every time). **Design change (approved by the developer):** the first design connected as a superuser and switched role per transaction, which `RESET ROLE` undid; replaced by two connections.
- **Deviations:**
  - `pnpm db:seed` moved to 1.2: the demo tenant is a Better Auth organization, which arrives there.
  - The "sample table" is a test-only entity (`IsolationProbe`), not a shipped module.
  - `tsx` runs the migrate CLI; esbuild's install script is denied in `pnpm-workspace.yaml` (`allowBuilds`), it is not needed.
  - ADR 0008 is this item's ADR; the Puck prototype (1.9) takes the next free number.
- **Follow-ups:**
  - 1.2: the Better Auth CLI joins `pnpm db:migrate`; seed data.
  - 1.3: module migrations join `coreMigrations` through the module registry; add a check that every table the app role can reach has forced RLS or is allowlisted.
  - Phase 7 (self-host package): refuse weak app-role passwords outside development; document `revoke connect … from public` on shared servers.
  - RLS does not stop code that runs arbitrary SQL (`set_config` is callable by any role): no string-built SQL with user input, ever.
