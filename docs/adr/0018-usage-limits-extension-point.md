# 0018 — Usage limits extension point, for the hosted edition only

- **Status:** Accepted. Replaces the sentence of [ADR 0012](0012-creator-panel-routes-and-session-checks.md) that the usage slot's extension mechanism comes with PLAN 1.8. How the sidebar's usage slot is filled is superseded by [ADR 0052](0052-panel-extension-points.md).
- **Date:** 2026-12-03

## Context

PLAN 1.8 asked for usage counters (active students per month, courses, products, communities, pages, funnels, watch hours, storage, seats) and a limits extension point. ADR 0004 and CLAUDE.md invariant 9 already say that the open-source app has no limits, and that commercial code plugs in only through `defineModule` and extension points with a working open-source default.

The first plan put the counters, a usage block for the sidebar and a seats counter into this repository. All of it would only ever serve the hosted edition: with no limits, the block never shows and nobody reads the counters. The developer decided that the open-source app is not limited at all, and that only OpenEduro Cloud limits its own installations.

## Decision

- **No limit implementation in this repository.** A self-hosted installation is never limited. `installedModules` provides no limits, and a test in `packages/app` fails if one is added.
- **One extension point in `@openeduro/platform`:**
  - `usageLimits` in `defineModule`. Only a hosted edition's module sets it, and the registry accepts at most one module that does.
  - The function gets the creating tenant's `TenantContext` and `{ kind, amount }`, and answers `{ allowed: true }` or `{ allowed: false, used, limit }`. It counts through `context.em` and the modules' public functions. The amount is measured by the server, never taken from a client's claim.
- **Only creating can be limited.** `LimitedCreation` is `course`, `product`, `community`, `page`, `funnel`, `file` or `seat`.
  - Only creations exist as kinds: watching, learning and students' access have no kind, so no provider can refuse them (invariant 9).
  - Calling the gate only on creation paths, before the creation and in the same transaction, is a review rule; the code cannot enforce where it is called.
- **Modules ask through a gate.** `usageGate(registry).assertCanCreate(context, kind, count = 1)`, or `assertCanCreate(context, 'file', bytes)`:
  - a file's size is required by type, since a missing one would let any file pass a storage limit;
  - without a provider, or for nothing added (an empty file), it returns at once, with no query;
  - before asking a provider, it checks that `context.tenantId` is the tenant of the open `withTenant()` transaction (the same check as `bus.emit`), so a provider never counts for the wrong tenant;
  - it throws `UsageLimitReached { kind, amount, used, limit }` when the provider refuses. The message is for logs; screens show their own translated text;
  - an amount that is not a whole number of 0 or more throws `RangeError`, in every edition;
  - `defineModule` refuses a `usageLimits` that is not a function, so a broken provider cannot quietly turn limits off.

  From Phase 2, a module function that creates a limited thing takes the `UsageGate` as a parameter, so it is at hand on every creation path. `TenantContext` stays as it is.

- **Counting is not part of the core.** The hosted edition counts in its own repository, through the public functions the modules expose anyway (dashboard tiles, lists). Watch hours stay with the video module (ADR 0007), because self-hosters pay for them in their own Bunny account.
- **The sidebar usage slot.** It stays an empty `usage` prop of `SidebarNav` in `@openeduro/ui`. How the hosted edition fills it belongs to its own composition, not to this repository.

## Alternatives considered

- **Counters and the usage block in the core** (the first plan of 1.8): code that never runs in the open-source app, and a public list of what the hosted edition charges for.
- **A central counter table that modules increment:** it can drift from the real data, needs decrements on every deletion, and still only serves the hosted edition.
- **No extension point until Phase 2:** the contract would be designed under the pressure of the first course screens. Today it is one small file with tests.
- **The gate inside `TenantContext`:** every place that builds a context would change, and a context built without it would fall back silently to no limits.

## Consequences

- Phase 2 and later modules await `assertCanCreate` before creating a limited thing. Their actions handle `UsageLimitReached`, which never happens in the open-source app (mockup `CourseList`: "Istniejące elementy działają bez zmian").
- A list that shows the limit before the creator tries (mockup `CourseList`: "7 z 25 kursów" and the limit notice) needs a read-only question as well. The extension point gains it with its first list (Phase 2).
- The open-source tests never see a refusal. Phase 2 gives modules a refusing gate for their tests, and type-aware lint (`no-floating-promises`) so a gate that is not awaited is caught.
- Seats: Better Auth checks members and invitations in its own connection, outside the tenant transaction, and expects a number. PLAN Phase 7 (Team) decides how invitations ask this extension point. Until then Better Auth's own defaults cap an organization at 100 members and 100 pending invitations; nobody can be invited from the panel yet.
- Two creations at the same moment can both pass a limit. The provider gets the transaction and can lock if it needs an exact limit; the core does not decide that for it.
- The hosted edition needs its own way to show usage and plans in the panel. It is out of scope here.
