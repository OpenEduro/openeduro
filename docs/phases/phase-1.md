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

## 2026-12-02 — 1.2a Auth backend and organizations

- **Item:** 1.2a (PLAN item 1.2 split: the screens moved to 1.2b, after i18n and the UI kit; approved by the developer).
- **Change:** PR #8.
- **Built:**
  - `packages/auth`: Better Auth 1.7 + organization plugin (`createAuth`, `authConfigFromEnv`, `tenantIdOf`), account rules (`passwordProblem`, `nameProblem`, terms), PL/EN verification and reset emails, `EmailSender` with an SMTP adapter, `migrateAuth`, `seedDemo` and the `db:migrate`/`db:seed` CLIs.
  - Core migration `Migration20261202010000AuthSchema` (schema `auth` + grants for the app role).
  - `apps/web`: `/api/auth/*` route, lazy auth instance, root `.env` loaded by `next.config.ts`.
  - Mailpit in docker compose and CI; `local.sh` migrates a dedicated `openeduro_e2e` database before e2e.
  - ADR 0009; `nodemailer` brought the MIT-0 licence, added to the allowlist with the developer's approval.
- **Tests:** `packages/auth` has 74 Vitest cases (`auth.test.ts` on Postgres, `env.test.ts`, `emails.test.ts`, `redirect.test.ts`), written first and seen failing; `apps/web/e2e/auth.spec.ts` (2 Playwright cases at the API level, with real emails through Mailpit). Manual: `docs/test-cases/1.2a-auth-backend.md` TC-1.2a-01 … 09; TC-1.2a-01, -04 and -05 checked against the dev server.
- **Reviews:** `typescript-reviewer` and `security-reviewer` agents (no CRITICAL). Fixed:
  - production now refuses an empty `TRUSTED_PROXIES` (otherwise the sign-in limit could be bypassed or lock everyone out), placeholder or low-entropy secrets, http URLs and a missing `EMAIL_FROM`;
  - opening a verification link no longer signs in (an attacker could register a victim's address and share the account);
  - terms acceptance is recorded only for email sign-up, not for Google;
  - the reset email is sent in the background, so timing does not reveal accounts;
  - password rules also on `/set-password`, name rules on `/update-user`;
  - pool cleanup when setup fails, one auth instance across hot reloads, a seed that recovers from a half-finished run, no `as never` cast;
  - **an open redirect found by a new test** (the security reviewer had judged it fine): a `callbackURL` given at sign-up reached the verification link; every redirect target is now checked. The re-review found a bypass with a tab (`/\t/evil.com`); control characters, whitespace and backslashes are now refused, with direct tests for 21 targets;
  - `TRUSTED_PROXIES` refuses `/0` ranges; failed sends are logged without the address.
- **Accepted risk (developer's decision):** the app role can read the `auth` schema, including password hashes and session tokens; a separate Better Auth role was declined for now. OAuth tokens are encrypted at rest.
- **Deviations:**
  - The e2e tests drive the HTTP API, not the browser: there are no screens yet (1.2b).
  - Sign-up tells that an account already exists, which Better Auth hides by default; kept as in the mockup (developer's decision, ADR 0009).
  - Rate limiting is per client IP (5 sign-in attempts per 15 minutes), not an account lock (developer's decision).
  - Demo password `Demo12345!`: the mockup's `Demo1234!` is shorter than the 10-character rule.
  - Relative imports in TypeScript packages no longer carry `.js`: Turbopack could not resolve them in workspace packages (`CLAUDE.md` conventions updated).
- **Follow-ups:**
  - 1.2b: the four screens and a browser-driven e2e; security headers (`Referrer-Policy: no-referrer`) on auth pages; ask Google users to accept the terms; before enabling Google, drop the password of an account when Google is linked to it (ADR 0009, residual risk).
  - Later: a per-address limit for reset/verification emails; removing unverified accounts after a few days.
  - 1.3: RLS coverage check with `auth` allowlisted.
  - Phase 7: document `TRUSTED_PROXIES`, SMTP, `EMAIL_FROM` and `BETTER_AUTH_SECRET` for self-hosters, and that pgBouncer in transaction mode does not accept the auth pool's `search_path` startup parameter.
