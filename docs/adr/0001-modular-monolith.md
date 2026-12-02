# 0001 — Modular monolith with framework-agnostic modules

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

OpenEduro is built by a very small team and must run both as a hosted service and as a self-hosted `docker compose` install. It also needs a public API and, later, third-party extensions. Business logic must therefore be reusable from the web app, background jobs and the public API without being tied to one framework.

## Decision

A modular monolith in one pnpm + Turborepo monorepo:

```
apps/web      Next.js: UI + thin route handlers / server actions
apps/worker   background jobs
modules/*     business modules (courses, community, booking, payments, video, …): logic only, no Next.js
packages/*    shared: db, auth, i18n, ui, config, testing
```

- Business logic lives in TypeScript modules that do not depend on Next.js. The web app and the worker import the same modules.
- Each module has a public contract (functions + typed events) and never reads or writes another module's tables.
- Modules talk through direct calls to that contract and through internal events (e.g. `order.paid` → courses grants access, community adds the member to a group).
- Components, route handlers and server actions contain no business logic; they validate input, call modules and render.
- The public API is a thin layer over the same module functions.
- Self-hosted deployment: web + worker + PostgreSQL containers.

## Alternatives considered

- **Everything in Next.js:** logic glued to the framework; the public API becomes an afterthought.
- **A separate backend API (Fastify/Hono) from the start:** two deployments and more work. It can still be extracted later because modules are framework-agnostic.
- **Microservices:** operating cost far too high for a small team.

## Consequences

- One deployable unit, one database, simple local development.
- Module boundaries are enforced by convention, by lint rules (no Next.js imports in `modules/`) and by review.
- Extracting a module into its own service later stays possible because it already has a contract.
