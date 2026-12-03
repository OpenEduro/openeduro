# 0015 — Platform deletion and data export

- **Status:** Accepted. The event decision (one delayed `organization.deletion-scheduled`) is superseded by [ADR 0017](0017-deletion-events-and-owner-notices.md).
- **Date:** 2026-12-03

## Context

PLAN item 1.7 adds the "Dane i RODO" settings section of mockup `DataPrivacy`. Positioning promises "full data export", and the creator must be able to delete the account and the platform. Several things need a decision:

- **When the data goes.** The mockup says deleting the account turns the platform off and deletes the data after 30 days.
- **How the data goes.** Every module keeps its own tenant-scoped tables, and a module never touches another module's tables (CLAUDE.md, invariant 1). The accounts live in Better Auth's `auth` schema.
- **What the export holds now.** The mockup's ZIP (JSON, CSV and files) needs courses, students, orders and file storage, none of which exist before Phase 2.
- **Who may do it.** Owners and admins both manage the platform's settings (ADR 0014).

## Decision

- **Deletion has a 30-day grace period.** "Zleć usunięcie konta" stores `deletion_due_at` (now + 30 days) on `organization_profile` and emits `organization.deletion-scheduled` in the same transaction, as a job that starts at that moment (`bus.emit(…, { startAfter })`, pg-boss `startAfter`).
- **The platform closes at once.** While a deletion is scheduled, `requirePlatform()` sends every panel page to "Dane i RODO". Only that page (export and cancellation) and the account screen (sign out, password, 2FA) stay open (`requirePlatform({ whileDeleting: true })`).
- **Cancelling clears the date.** The queued job still runs on the original date, finds no due deletion and does nothing. Scheduling again queues a new job for the new date; a request while one is scheduled keeps the first date.
- **The job tolerates clock drift.** pg-boss starts it by the database's clock and the handler checks the due time by the worker's, so a deletion due within 5 minutes counts as due.
- **The worker deletes everything generically.** The `platform-deletion` module in `@openeduro/app` listens to the event:
  - `deleteTenantData` from `@openeduro/platform` deletes the tenant's rows from every installed entity with a `tenant_id`, in reverse registration order, inside the job's tenant transaction (RLS applies).
  - `deletePlatformAccounts` from `@openeduro/auth` then deletes every member who belongs to no other organization (with their sessions, sign-in methods and 2FA), and last the organization with its members and invitations. Because the organization goes last, a retry finds the remaining members again.
  - A failure is retried every hour for about a day (24 × 1 hour, no growing delay: `retryBackoff: false`, a new `JobOptions` field). Both steps are safe to run again.
  - A hosted edition that adds modules creates `platformDeletionModule` over its own module list, so their tables are covered too.
- **Owner only.** Scheduling and cancelling need Better Auth's `organization:delete` permission, which only the owner role has (`canDeleteOrganization`). Better Auth's own `/organization/delete` stays disabled (ADR 0014). The export is open to owners and admins (`canManageOrganization`).
- **The export is a JSON file for now.** "Pobierz dane (JSON)" returns the account (name, email, language), the platform (name, address) and the `organization` module's data (`exportOrganizationData`: profile and invoice data), in a versioned format (`format: "openeduro-export"`, `version: 1`). The ZIP of the mockup, with every module's data and files and an import into a self-hosted instance, comes in Phase 7.

## Alternatives considered

- **Each module listens to the event and deletes its own rows:** every module would have to remember it, and a module that forgets keeps personal data after the deletion. One generic step over the registry covers every module, present and future. A module that needs more (e.g. files in storage, Stripe objects) can still listen to the same event.
- **Deleting at once, without a grace period:** the mockup promises 30 days, and a mistake or a hijacked session would destroy the business irreversibly.
- **A daily sweep for due deletions instead of a delayed job:** it needs a scheduler and a query over all tenants outside a tenant context. The delayed job carries its tenant and keeps to ADR 0010.
- **Better Auth's `/organization/delete`:** it removes the organization at once, from the browser, and leaves the module data behind.
- **Admins may delete too:** deleting the business is the owner's decision; admins can still export.

## Consequences

- The worker needs the auth environment (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SMTP_URL`, `DATABASE_URL`) besides the database: the deletion job opens Better Auth. The worker already reads the root `.env`.
- A deleted owner's account goes with the platform. A member of another organization (not possible in the open-source app, which has one platform) keeps their account.
- The student area and the public pages (Phase 2) must also treat a platform with `deletion_due_at` as closed.
- Payments (Phase 3) must cancel students' active subscriptions when the deletion is scheduled, as the mockup says; the payments module will listen to the same event.
- Backups made before the deletion still hold the data until they expire; the self-hosting guide must say so.
