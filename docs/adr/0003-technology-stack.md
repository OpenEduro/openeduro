# 0003 — Technology stack

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The stack must fit the modular monolith (0001) and RLS-based multi-tenancy (0002), be productive for a small team working with AI assistance, and run self-hosted without paid services.

## Decision

| Area             | Choice                                                  | Notes                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language         | TypeScript, strict                                      | TypeScript 6.0 for now; 7.0 once typescript-eslint supports it                                                                                                                                          |
| Web framework    | Next.js (App Router) + React                            | UI and thin route handlers only (0001)                                                                                                                                                                  |
| Monorepo         | pnpm workspaces + Turborepo                             |                                                                                                                                                                                                         |
| Database         | PostgreSQL                                              |                                                                                                                                                                                                         |
| ORM              | MikroORM                                                | Native PostgreSQL RLS: policies as entity metadata managed by the schema generator; per-request session context via `set_config(..., true)` after each `begin`, safe with pgBouncer in transaction mode |
| Job queue        | pg-boss                                                 | Queue on PostgreSQL; no Redis in the MVP                                                                                                                                                                |
| Auth             | Better Auth + organization plugin                       | An organization is a tenant                                                                                                                                                                             |
| UI               | Tailwind + shadcn/ui (Radix), Lucide icons, Geist fonts |                                                                                                                                                                                                         |
| File storage     | Any S3-compatible storage                               | Video goes to the video provider (0007)                                                                                                                                                                 |
| Email            | Adapter: API provider or SMTP                           | SMTP for self-hosted                                                                                                                                                                                    |
| Creator payments | Stripe Connect                                          | Payments go to the creator's own account; the platform takes no application fee                                                                                                                         |
| Errors           | Sentry SDK                                              | Enabled only when its environment variable is set                                                                                                                                                       |
| Tests            | Vitest + Playwright                                     | Including tenant isolation tests (0002)                                                                                                                                                                 |
| Deployment       | Docker                                                  | Self-hosted: `docker compose up` → web + worker + PostgreSQL                                                                                                                                            |

**Better Auth and MikroORM side by side:**

- Better Auth uses its built-in adapter (a `pg` pool with Kysely underneath) in a separate `auth` schema, migrated with the official Better Auth CLI.
- MikroORM owns all module tables. Modules reference auth through `user_id` and `organization_id` (= `tenant_id`).

## Alternatives considered

- **Community MikroORM adapter for Better Auth** (e.g. `better-auth-mikro-orm`): little usage, does not manage the schema, does not work with the Better Auth CLI.
- **Redis from day one:** not needed until measurements show it; pg-boss covers jobs.

## Consequences

- Two migration tools: the Better Auth CLI for `auth`, MikroORM for modules.
- Changing any row of this table requires a new ADR.
