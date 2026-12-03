# 0012 — Creator panel routes and session checks

- **Status:** Accepted. The usage slot's extension mechanism is decided by [ADR 0018](0018-usage-limits-extension-point.md), not by PLAN 1.8.
- **Date:** 2026-12-02

## Context

PLAN item 1.5c adds the creator shell (mockup `Main`). It needs a URL space for the creator panel and a rule for how pages know who is signed in. The same host will also serve the creator's public pages and student area (Phase 4), resolved by subdomain (PLAN 1.6), and self-hosted installs often have a single domain.

Next.js layouts render in parallel with their pages and do not run again on client-side navigation. Server layouts also cannot read the request URL.

## Decision

**Routes.** The creator panel lives under `/admin` (`apps/web/app/admin`). `/` stays free for the creator's public site.

**Shell.** `app/admin/layout.tsx` renders the shell around every panel page. A catch-all `app/admin/[...section]` returns the panel's 404 page inside the shell, so menu items of sections that are not built yet stay usable.

**Session checks.**

1. The admin layout calls `requireSession()` (`apps/web/lib/session.ts`): the Better Auth session, looked up once per request with React `cache`, or a redirect to `/login?callbackURL=<path>`.
2. `proxy.ts` gives the layout the requested path: on `/admin/*` requests it always overwrites the `x-openeduro-path` header. `loginUrl()` accepts only panel paths as the callback; anything else falls back to `/admin`.
3. The layout check is for navigation only. Every page and every server action that reads or changes data checks the session (and, from Phase 2, the tenant) itself, through the same `requireSession()`. Data access never relies on the layout having run.

## Alternatives considered

- **Panel at `/`, public site elsewhere.** It would make the panel the default for every visitor of a creator's subdomain, and the public site would need its own prefix.
- **A separate host for the panel (`app.` subdomain).** It is cleaner for a hosted edition, but adds DNS and cookie setup to every self-hosted install. It can still be added later as a rewrite to `/admin`.
- **Session check in `proxy.ts`.** Next.js documents proxy for optimistic checks only. It would also add a database lookup to every panel request on top of the one the pages need.
- **Redirect to `/login` without a callback.** Simpler, but deep links (for example from emails) would land on the dashboard after signing in.

## Consequences

- New panel pages go under `app/admin/` and get the shell and the session redirect without extra code. They must still check the session before touching data.
- The login screen (1.2b) must validate `callbackURL` again with `isSafeRedirect` from `@openeduro/auth`; it is user-controllable on that page.
- A hosted edition can point its help link elsewhere with `HELP_URL`, and fill the sidebar's usage slot (empty in the open-source app; the extension mechanism comes with PLAN 1.8).
