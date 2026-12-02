# 0008 — Tenant context and database roles

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

ADR 0002 puts every tenant in one PostgreSQL database and relies on Row-Level Security (RLS). RLS only protects data when three things hold:

- the tenant is known to the database in every transaction, without leaking between pooled connections;
- the queries run as a role that RLS applies to: superusers and `BYPASSRLS` roles always skip RLS, and table owners skip it unless it is forced;
- the policies match the entity definitions and cannot drift from them.

The default user of the PostgreSQL Docker image, used locally and in CI, is a superuser. A first design connected as that user and switched to a restricted role with `SET LOCAL ROLE` per transaction; a security review showed that any code able to run SQL could undo it with `RESET ROLE` and read every tenant. This ADR records the design that replaced it.

## Decision

**Two connections.**

- The application (web, worker) connects as `openeduro_app` through `DATABASE_URL`. That role logs in with a password, is not a superuser, has no `BYPASSRLS`, `CREATEROLE`, `CREATEDB` or `REPLICATION`, owns no tables and is a member of no other role. `connectApp()` refuses to start otherwise.
- Migrations connect as the owner through `DATABASE_ADMIN_URL`, only in `pnpm db:migrate`. The owner needs `CREATEROLE` (or superuser) for the first core migration; the default user of the PostgreSQL Docker image qualifies.

**Role.** The first core migration creates `openeduro_app` (`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`) and refuses an existing one with extra privileges or role memberships, because roles are cluster-wide. It grants `USAGE` on the schema and default privileges (`SELECT, INSERT, UPDATE, DELETE` on tables, `USAGE, SELECT` on sequences) on everything the owner creates afterwards; the migrations table is created before that and stays out of reach. Migrations never hold passwords: after migrating, `pnpm db:migrate` gives the role `LOGIN` and the password from `DATABASE_URL` (retrying only PostgreSQL's "tuple concurrently updated" when several databases are migrated at once). That `ALTER ROLE` statement carries the password in clear text: keep MikroORM debug logging off for migrations and do not log DDL statements (`log_statement`) on production servers.

**Entities.** A tenant-scoped entity spreads two helpers from `@openeduro/db` into `defineEntity()`:

- `tenantProperties`: a `tenant_id` UUID column with an index;
- `tenantScoped`: a default `tenant` filter flagged `rls: { setting: 'app.tenant_id' }`, plus `rowLevelSecurity: 'force'`. MikroORM compiles the filter into an RLS policy (`tenant_id = current_setting('app.tenant_id')::uuid`) for reads and writes, so the ORM filter and the database policy come from one declaration. The filter throws when it has no tenant id, so a missing tenant never becomes "no filter".

**Transactions.** All business data is accessed through `withTenant(orm, tenantId, work)`:

- it rejects a `tenantId` that is not a UUID before touching the database;
- it forks the entity manager without inheriting any request context, sets the `tenant` filter parameters, and runs `work` in one transaction;
- inside the transaction MikroORM issues `set_config('app.tenant_id', …, true)`, which is transaction-local and therefore safe with connection pooling (including pgBouncer in transaction mode). It also issues `set local role openeduro_app` as a second layer; for a connection that already is `openeduro_app` it changes nothing.

Outside `withTenant`, ORM queries on tenant-scoped entities fail on the missing filter parameters, and raw SQL fails because `app.tenant_id` is not a UUID.

**Migrations** are registered in code (`migrationsList`), not discovered from files.

**Tests.** `@openeduro/testing` provides `createTestDatabase()`: a fresh database per test file, migrated and given tables as the owner, and an ORM that connects as `openeduro_app` exactly like the app. `expectTenantIsolation()` proves for an entity that another tenant cannot list, read with raw SQL, update, delete or plant rows, and that a tenant cannot move its rows to another tenant. It only accepts an actual RLS violation as proof. Every tenant-scoped entity must pass it.

## What this protects against, and what it does not

- **Protects against** application bugs: a forgotten tenant filter, a raw query, a query outside `withTenant`, a write with the wrong `tenant_id`. These fail at the database even when the ORM is bypassed.
- **Does not protect against** an attacker who can execute arbitrary SQL as the application (for example through SQL injection): `set_config('app.tenant_id', …)` can be called by any role. The defences there are parameterized queries only (no string-built SQL with user input), input validation at the edge, and review.

## Alternatives considered

- **One connection as the owner or a superuser, switching role per transaction:** undone by `RESET ROLE`; rejected after the security review.
- **ORM filter only, no RLS:** one missed filter or one raw query leaks data.
- **Session context per pooled connection** (`sessionContext: 'connection'`): state can survive into another tenant's request if a reset is missed; transaction-local settings cannot.
- **Hand-written policies in migrations:** drift from the entity definitions.

## Consequences

- Two connection strings in every environment (`DATABASE_URL`, `DATABASE_ADMIN_URL`); self-hosters set both.
- The application role's password is shared by every database in a cluster; tests set it from `DATABASE_APP_PASSWORD_TEST`, which must match local development.
- Default privileges make every new table in `public` reachable by the application role. A check that every such table has forced RLS or is on an explicit allowlist arrives with the module registry (PLAN item 1.3), when modules start adding tables.
- Code that legitimately works across tenants (e.g. maintenance jobs) needs its own ADR.
- Before the self-host package (Phase 7): refuse weak application-role passwords outside development, and document `revoke connect … from public` for servers shared with other databases (the role can log in to every database of its cluster).
