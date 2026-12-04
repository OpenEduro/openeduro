# 0023 — Courses, module search and generated migrations

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

PLAN 2.1 brings the first real business module: courses, built by the creator in the panel (mockups `CourseList`, `NewCourse`, `CourseEditor`, `ModuleEditor`, `LessonEditor`, `CourseSettings`). Several earlier decisions wait for it:

- ADR 0010: real modules generate their migrations from their entities, with tooling that arrives with the first module.
- PLAN 1.7: the panel search (`/admin/search`) gets its module contract from the first searchable module.
- ADR 0018: lists need a read-only usage question, modules need a refusing gate for their tests, and a gate that is not awaited must be caught.

The mockups also show things whose data lives in modules that do not exist yet: prices (payments), students and their access (enrolments), lesson videos and files (video, storage), certificates and communities.

## Decision

**Course model** (`@openeduro/courses`):

- A course holds modules, a module holds lessons, each in order (`position`, without gaps).
  - Deleting a course deletes its modules and lessons (foreign keys with `on delete cascade`).
  - Deleting a module moves its lessons to the end of another module of the course, or deletes them with it.
- A course has a title, an address (`slug`, unique on the platform), a language (PL or EN) and a status and visibility:
  - status: draft or published; publishing needs at least one lesson;
  - visibility: public (in the catalogue), hidden (only by its link) or private (only students added by hand).
- A lesson has a kind (video, text, audio), a release (at once, some days after enrolment, or on a date in the platform's time zone), a completion rule (watching 90% of its video, or the "Ukończ" button) and a free-preview flag. Modules have a release too (at once or some days after enrolment).
- **What waits for other items** (developer's decisions while planning 2.1):
  - a lesson's content: it is edited in the page builder once its editor meets the accessibility conditions of ADR 0019 (PLAN 1.10 B3), and stored as a builder document; video and audio come with the video module and file storage (PLAN 2.2);
  - release, completion and free preview are stored now and applied in the student area (PLAN 2.3);
  - access duration, prerequisite course and capacity come with enrolments (2.3); price, compare-at price and installments with payments (Phase 3); the certificate and community switches with their modules (Phases 5 and 6);
  - the "Kurs wideo" template comes with video (2.2), "Kurs z certyfikatem" with certificates (Phase 5); a new course starts empty or as a copy of another course's program and settings.
- **Public address:** a course is served at `/courses/<slug>` on the platform's address. Routes are in English whatever the platform's language (developer's decision); there are no locale prefixes in URLs.
- **Search text:** a course stores its title as search compares it (`search_key`: lowercase, without diacritics, `ł` as `l`), so lists and the panel search find "Łagodny" by "lagodny" without a database extension.
- **Tenancy:** a child row's foreign key is checked by PostgreSQL without RLS, so the module never takes a parent id on trust: it looks the parent up first (`not-found` for another platform's course or module) and refuses moves to another course (`invalid-target`).

**Module search:**

- A module adds `search(context, query, { limit })` to `defineModule` and returns hits `{ kind, id, title }` of the tenant's own data. The query is plain text: a module must not treat it as a pattern.
- `searchModules(registry, context, query, { limit })` asks every installed module that can search, inside the tenant's transaction and in dependency order, and leaves out modules with no hits. The web app turns a module's hit into a link.

**Generated migrations:**

- `schemaDrift({ adminUrl, registry })` returns the statements that would bring the database to the installed entities (never a drop). A test fails when the installed modules' migrations and entities disagree.
- `pnpm db:migration <module> <Name>` runs every migration on a throwaway test database and writes MikroORM's difference as the module's next migration. For a tenant-scoped entity that includes enabling and forcing RLS and the policy `<table>_tenant_policy` (its `using` check applies to writes too). The generator refuses a statement that touches another module's table or that it cannot read.
- The `i18n` and `organization` modules get new migrations that give their indexes, constraints and policies the names MikroORM derives, so the drift check holds for every installed module. Earlier migrations are not edited.

**Usage limits (ADR 0018 follow-ups):**

- `UsageGate.canCreate(context, kind)` answers a list whether one more thing can be created, without throwing; creating still goes through `assertCanCreate`.
- `@openeduro/platform/testing` exports `refusingUsageGate()`, so modules test their handling of `UsageLimitReached`.
- ESLint runs with type information and `@typescript-eslint/no-floating-promises`, so an unawaited gate (or any promise) fails lint.

## Alternatives considered

- **Lesson content now as Markdown or in a separate rich text editor:** a second content format next to the builder's, and code to throw away once lessons use the builder.
- **The lesson as a builder document with one text block now, the full builder later:** ties 2.1 to builder code that was being rebuilt (1.10 B2).
- **Polish public paths (`/kursy/<slug>`):** paths would differ by platform language, or English platforms would get Polish URLs.
- **PostgreSQL's `unaccent` for search:** an extension to install on every database, including self-hosted ones; a stored search key needs none.
- **Hand-written migrations with their own names:** what 1.x did; nothing checked that they matched the entities, and every new table repeated the RLS boilerplate.

## Consequences

- Every new module table comes from `pnpm db:migration`; the drift test fails when an entity changes without a migration.
- Schemas without entities (`auth`, `pgboss`) are never part of the drift, as drift never drops anything.
- The automatic isolation test of installed entities builds sample rows from the discovered metadata, planting a parent of the same tenant for child entities (`expectTenantIsolation({ owner })`).
- Course deletion and archiving have no mockup yet; the limit message of `NewCourse` mentions archiving, which is not offered.
- Only the platform's owners and admins change courses (as with the platform's data), until basic roles arrive with the team (PLAN Phase 7).
- Every change of a program locks its course row, so concurrent edits (two tabs, quick moves) keep positions without gaps.
- Typing a module's name before deleting it with its lessons is a safeguard of the screen; the module function deletes on request.
- **Accepted for now:**
  - a child row's tenant is not tied to its parent's by the database (no composite `(tenant_id, id)` foreign keys); the module's lookups through RLS keep them together, and a composite key can be added when a code path needs the guarantee;
  - search is a scan of the platform's own courses (`ILIKE` on `search_key`); a trigram index comes when lists grow; the data export reads the courses one by one.
- Phase 2 is delivered as 2.1 (this), 2.2 (video and files) and 2.3 (student area) in `docs/PLAN.md`.
