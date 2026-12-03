# 0017 — Deletion events and owner notices

- **Status:** Accepted. Supersedes the event decision of [ADR 0015](0015-platform-deletion-and-data-export.md).
- **Date:** 2026-12-03

## Context

ADR 0015 emits a single event, `organization.deletion-scheduled`, with `startAfter` set to the due time. Its listeners therefore run only when the deletion is due, 30 days after the request. Two things need to happen at the moment of the request:

- **The owners must hear about it.** A deletion requested from a hijacked session must not go unnoticed for 30 days. The same goes for a cancellation (PLAN 1.7b).
- **Payments must cancel the students' subscriptions** when the deletion is scheduled (Phase 3, mockup DataPrivacy). ADR 0015 said the payments module would listen to "the same event", which would come a month late.

## Decision

- **Three events of the `organization` module.** None has a payload: the tenant travels with the job, and the listeners read the deletion's current state from the profile.
  - `organization.deletion-scheduled`: emitted at once when the owner requests the deletion;
  - `organization.deletion-due`: emitted in the same transaction with `startAfter` set to the due time. The deletion job of ADR 0015 listens to it and keeps its checks and retries;
  - `organization.deletion-cancelled`: emitted at once when the owner cancels.
- **Owners are emailed from the worker.** The `platform-deletion` module listens to `deletion-scheduled` and `deletion-cancelled` with `job` listeners. They call `auth.sendDeletionNotice()` from `@openeduro/auth`, which:
  - emails every member with the `owner` role, not admins or members;
  - writes in the owner's panel language, or the installation's default if none is set;
  - names the platform and, for a request, the due time in the platform's time zone;
  - links to "Dane i RODO", where the deletion is cancelled and the data downloaded.
- **A notice describes the current state.** When the job runs, the request notice is sent only if a deletion is still scheduled, with its current date. The cancellation notice is sent only if nothing is scheduled again. A late job or a retry never contradicts a newer state.
- **A failed send fails the job, which is retried.** Every owner is tried first, then the job fails if any send failed. The error keeps only the SMTP codes, because the job's error is stored without tenant RLS.
- **Repeated requests send nothing.** The rules of ADR 0015 stay: a request while one is scheduled and a cancellation with nothing scheduled are no-ops, and they emit no events.

## Alternatives considered

- **Sending the email from the server action:** it would go out even if the transaction rolled back, it would not retry, and it would put sending in Next.js (CLAUDE.md, invariant 2).
- **Keeping one delayed event and adding an immediate `deletion-requested`:** the existing name would keep meaning "due", and every later listener would have to read ADR 0015 to know when it runs.
- **A `sync` listener:** it runs in the request's transaction, so a slow or failing SMTP server would block or roll back the request.

## Consequences

- The e2e suite starts a worker for the fresh installation (`workerCommand` in the Playwright config), so the owner's journey checks both emails in Mailpit.
- New job queues: after updating, run `pnpm db:migrate` before starting the worker.
- A deletion scheduled before this change has its delayed job queued under `organization.deletion-scheduled`, which is now the notice. On the due date it sends a notice and deletes nothing, so such a deletion must be cancelled and scheduled again. Only development databases can have one: the change lands before any release.
- A retry after a partly failed send can email an owner who was already told a second time. The open-source app has one owner per platform, so this was accepted instead of one job per owner.
- Phase 3: the payments module listens to `organization.deletion-scheduled` to cancel subscriptions. Phase 2: the student area and the public pages read `deletion_due_at` as before.
- An owner without a panel language gets the installation's default language (`DEFAULT_LOCALE`), like the other auth emails.
