# 0002 — Multi-tenancy: shared database, `tenant_id` and Row-Level Security

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

A hosted edition serves many small creators from one installation. Self-hosted installs usually serve one organization. Data of one tenant must never be visible to another, and a single missed `WHERE` clause must not be enough to leak it.

## Decision

- One PostgreSQL database with a shared schema. Every business table has a `tenant_id` column and Row-Level Security (RLS) enabled from its first migration.
- The tenant context is set at the start of every transaction; business data is never queried outside a tenant-scoped transaction.
- Every business table has an automated test that tries to read and write another tenant's rows and must fail.
- Tenants are resolved by domain: a subdomain for everyone, custom domains later.
- A dedicated installation for one large customer is the same application with a single tenant. There is no third mode in the code.
- Self-hosted runs the same application with one tenant. Several organizations in one self-hosted install is a commercial feature (see 0004).

## Alternatives considered

- **Schema per tenant:** every migration runs once per tenant.
- **Database per tenant:** thousands of databases, migrations, backups and connections for small customers.

## Consequences

- The ORM must support setting the tenant context per transaction and generating RLS policies (one of the reasons for MikroORM, see 0003).
- The isolation test helper in `packages/testing` is mandatory for every module.
- RLS is a second line of defence: application code still filters by tenant.
