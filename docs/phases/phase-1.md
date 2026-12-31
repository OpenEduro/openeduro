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

## 2026-12-02 — 1.3 Module system and events

- **Item:** 1.3 Module system and events.
- **Change:** PR #9.
- **Built:**
  - `packages/platform` (`@openeduro/platform`): `defineModule`, `defineEvent` (zod payloads), `on(event, 'sync' | 'job', handler)`, `createRegistry` (unique ids, installed dependencies, no cycles, unique events and migrations, listeners only on their own or their dependencies' events, dependency order), event bus with the outbox pattern for jobs, `startWorker`, `installJobQueues`, `migrateAll`, `installedModules` (empty until Phase 2).
  - `pnpm db:migrate` is now one command in `@openeduro/platform` (core + module migrations, Better Auth, pg-boss schema and queues, app role login); the old CLIs in `db` and `auth` are gone.
  - `apps/worker` runs the job listeners (`pnpm dev` starts it).
  - `@openeduro/testing`: `expectRlsCoverage()`; `@openeduro/db`: migrations as a parameter.
  - ADR 0010; `CLAUDE.md` invariants 1 and 3 describe how to write a module.
- **Tests:** `packages/platform`: 28 Vitest cases (registry rules; events with sync and job delivery on a real pg-boss worker, rollback, validation, retries, tenancy; RLS coverage), written first and seen failing, with two test-only modules (`notes`, `activity`) and a leaky one. Mutation check: sending jobs outside the emitting transaction makes the rollback test fail. Manual: `docs/test-cases/1.3-modules.md` TC-1.3-01 … 04. No e2e: nothing a browser can observe.
- **Reviews:** `typescript-reviewer` and `security-reviewer` agents (no CRITICAL). Fixed:
  - **HIGH:** the application role could write every `pgboss` table, including `bam`, whose SQL the owner's pg-boss runs on the next migrate (SQL injection → owner rights). Grants are now least-privilege and reset on every migrate; a test asserts the control tables stay read-only or closed. The real worker in the tests found the two grants pg-boss needs beyond that (deleting job rows when retrying, worker `instance` rows).
  - `emit` checks the transaction's tenant and the registered event definition; a refused job (`send` returning null) is an error; jobs that fail validation are logged and dropped, not retried.
  - `expectRlsCoverage` also catches views, column grants, TRUNCATE, policies that do not check the tenant, and (after the re-review) a permissive catch-all policy next to the tenant policy.
  - Resource cleanup in the worker; a worker shutdown with a timeout and error handling; `z.input` for emit payloads; registry lookups by map, readonly results, an exact cycle path, and listeners must use the emitter's event object.
  - Tests that prove what they claim: the rollback test checks the job table directly with a positive control, the retry test counts attempts per title, and the worker starts once.
- **Deviations (approved by the developer):** routes, admin pages, settings and permissions are not part of `defineModule` yet; zod for event payloads; sample modules exist only in tests; pg-boss maintenance moves to a PLAN item before the first job module; the remaining `pgboss` exposure is an accepted risk with ids-only payloads.
- **Follow-ups:** schedule pg-boss maintenance before production data accumulates; migration generation tooling with the first real module (Phase 2); cross-tenant jobs need their own ADR.

## 2026-12-02 — 1.4 i18n

- **Item:** 1.4 i18n.
- **Change:** PR #10.
- **Built:**
  - `packages/i18n`, the first installed module: `MessageOverride` (tenant-scoped, forced RLS, hand-written migration), `setOverride` / `removeOverride` / `listOverrides` / `listOverrideLocales` / `exportOverrides` / `importOverrides`, `messagesFor()` (default language → requested language → tenant overrides) and `resolveLocale()` (cookie → Accept-Language → Polish).
  - `packages/app` (`@openeduro/app`): the installed module list and the `db:migrate` / `db:seed` CLIs, moved out of `platform` and `auth` to avoid a dependency cycle. The seed now also adds a demo override for Akademia Anny.
  - `apps/web`: next-intl with `i18n/request.ts`, `<html lang>` from the request, a translated tagline on the placeholder home page, and the app's database connection (`lib/db.ts`).
  - `packages/auth`: new sessions start in the user's organization (`activeOrganizationId`).
  - ESLint rule `openeduro/no-literal-ui-text`.
  - ADR 0011; `CLAUDE.md` invariant 7 says how to add messages.
- **Tests:** `packages/i18n` 24 Vitest cases (merging and fallback, locale choice, overrides incl. a new language, export/import, validation, tenant isolation); `packages/app` 2 cases (every installed module migrates, passes RLS coverage, and every tenant entity is isolation-tested automatically); `packages/config` 14 new cases for the lint rule; `packages/auth` 2 new cases; `apps/web/e2e/i18n.spec.ts` 3 Playwright cases (Accept-Language, cookie, Anna's override). All written first and seen failing. Manual: `docs/test-cases/1.4-i18n.md` TC-1.4-01 … 03.
- **Review:** combined security and code review (no CRITICAL or HIGH). Fixed: regional tenant languages (`pt-BR`) can be chosen from Accept-Language (case-insensitive match); a failed first database connection is no longer cached, and texts degrade to the shipped ones if overrides cannot be loaded; prototype keys are ignored when merging; import files are validated completely with limits (5000 texts, 20 languages, depth 6) and per-tenant caps; distinct-locale query and one tenant transaction per request; sessions start in the oldest organization; the lint rule also catches template literals, conditional and logical branches, `children` and fragments. TypeScript target raised to ES2024 (Node 24).
- **Deviations (approved by the developer):** no URL locale prefixes yet; overrides per tenant; own lint rule; the panel to edit overrides comes with the settings screens. next-intl's native helpers `@parcel/watcher` and `@swc/core` have their install scripts denied (prebuilt platform packages are used).
- **Follow-ups:** ICU syntax validation when the override panel lands; cache overrides if measurements ask for it.

## 2026-12-02 — 1.5a Design tokens and UI primitives

- **Item:** 1.5 (first of three PRs, approved split: 1.5a tokens + primitives, 1.5b composite components, 1.5c creator shell).
- **Change:** PR #11.
- **Built:**
  - `packages/design-tokens`: generator from `docs/design-system.json` to `tokens.css` (CSS variables for light, dark and system modes) and `theme.css` (Tailwind v4 theme). Adds the D-024 `*Foreground` status colours and dark-mode status colours, plus radii and font stacks. Both files are committed, and a test keeps them in sync with the generator.
  - `packages/ui` (shadcn-style, our source): Button, Input, Textarea with counter, native Select, Checkbox, RadioCards, Badge, Card, Skeleton and Progress, on Radix where it adds accessibility.
  - `apps/web`: Tailwind v4, Geist fonts, and a component reference page `/dev/ui` that is only served with `ENABLE_UI_SHOWCASE=1` (set for e2e).
  - The Geist fonts' licence (SIL OFL 1.1) is a named exception, with the developer's approval. Tailwind is a dev dependency, because its `lightningcss` is MPL-2.0 and build-time only.
- **Review** (`typescript-reviewer`):
  - **HIGH (fixed):** form control borders had 1.2–2.5:1 contrast, below the 3:1 that WCAG 1.4.11 requires and invisible to axe. A new `controlBorder` token is used for inputs, selects, textareas, checkboxes and radio cards, and a 3:1 non-text contrast test covers borders, focus rings and the progress bar.
  - **Also fixed:**
    - dark pressed buttons (4.22:1) and `mutedForeground` on `surfaceMuted` (4.34:1), with more text pairs under test;
    - the Textarea counter no longer announces every keystroke and recounts after a form reset;
    - Progress honours `max` and the indeterminate state, and requires a label;
    - radii are explicit in the Tailwind theme;
    - `Button asChild` can really be disabled;
    - the indeterminate checkbox;
    - a test that every colour utility used in components exists as a token, and light/dark key parity.
- **Tests:**
  - `packages/design-tokens`: 74 cases, the WCAG contrast of every text/background pair in both modes plus generator sync.
  - `packages/ui`: 14 cases (keyboard, ARIA, the counter with reset and controlled values, a disabled link button, no raw colours, and colour utilities that resolve to tokens).
  - `apps/web/e2e/ui-showcase.spec.ts`: axe with no WCAG 2.2 AA violations in light and dark mode, and keyboard use including arrow keys in RadioCards.
  - Manual: `docs/test-cases/1.5a-tokens-ui.md` TC-1.5a-01 … 04.
- **Deviations:**
  - Select is a styled native `<select>` rather than Radix Select (better keyboard and mobile behaviour).
  - Arrow-key navigation is tested in the browser, because jsdom does not reproduce Radix's roving focus. The test checks that arrows move focus and Space selects: whether an arrow key also selects at once raced inside Radix between runs.
  - The lint rule flagged currency codes on the reference page; they are now shown with `Intl.DisplayNames`.
- **Follow-ups:** the theme switch in account settings (1.7); public themes with the Warm palette (Phase 4).

## 2026-12-02 — 1.5b Composite UI components

- **Item:** 1.5 (second of three PRs).
- **Change:** PR #12.
- **Built:**
  - `packages/ui`: Dialog (Radix: focus trap, Escape, focus return), Snackbar (own status region, bottom-left, 5 s), Tabs (one level), Breadcrumbs with a back arrow, EmptyState, DataList (search, pagination, empty, loading, error, no-results, and a notice slot for limits), FormField + ErrorSummary + sticky SaveBar, and the FullScreenEditor shell.
  - `LinkProvider` + `Link`: `@openeduro/ui` links go through the app's router component, plain `<a>` by default. `apps/web` sets `next/link` once in the root layout, so links navigate without a full page reload, while `@openeduro/ui` and the modules that build screens from it stay free of Next.js (invariant 1). Approved by the developer during review.
  - Every text comes from the caller (i18n).
  - `apps/web`: `NextIntlClientProvider` and `NextLinkProvider` in the root layout, and a client demo on `/dev/ui`.
- **Review** (`typescript-reviewer`, accessibility focus):
  - **Fixed:**
    - FullScreenEditor is now a Radix modal dialog named by its title: focus moves in and is trapped, Escape and X call `onClose`, and there is no nested `<main>`. Radix returns focus only to a `Dialog.Trigger`, which the editor does not have, so the editor remembers the focused element itself and restores it on close (caught by e2e).
    - Dialog focus starts on the first field; the close button comes last in the tab order.
    - ErrorSummary takes focus after a failed save (`focusKey`). It moved to its own client file, so `FormField` with its render prop still works in server components.
    - DataList has one always-present status region (loading, no results, current page), a search landmark, and keeps focus on the search after "retry".
    - Snackbar: the 5-second timer pauses while the pointer or focus is on a message (WCAG 2.2.1); ids are per provider instead of module state.
    - EmptyState renders an `h2` by default with a `headingLevel` option; breadcrumb links get a visible focus ring.
  - **Not changed:**
    - "Errors shown by colour only": every error is text, and `Input`/`Select`/`Textarea` turn `invalid` into `aria-invalid`.
    - The close button inside the snackbar status region stays (the common toast pattern).
    - Controlled Tabs, a `kind` for assertive snackbars and a `formId` on SaveBar wait for their first use.
- **Tests:**
  - `packages/ui/test/composite.test.tsx`: 16 cases, written first and seen failing (30 in the package).
  - `apps/web/e2e/ui-composite.spec.ts`: axe with the dialog and the editor open and after interaction; initial focus, the error summary taking focus, Escape and focus return; arrows and Space in tabs; snackbar and list announcements through status regions; the editor as a modal dialog; breadcrumbs navigating without a page reload.
  - Manual: `docs/test-cases/1.5b-composite-ui.md`.
- **Deviations:**
  - The snackbar is our own small component instead of Radix Toast. Radix's announcements were not deterministic in tests, and it has built-in English screen-reader texts.
  - axe caught a list-semantics error in the first version (`role="status"` on a list); the status region now uses plain elements.
  - Timer tests use Vitest fake timers with `shouldAdvanceTime`: Testing Library only advances Jest's fake timers between events, so fully frozen timers hang `userEvent`.
  - Fix from 1.5a: `Button` had a leftover unreachable second `return`. Neither lint nor typecheck caught it, because typescript-eslint turns off `no-unreachable` and `tsc` only hints by default. The duplicate `return` is removed, and `allowUnreachableCode: false` is set in `tsconfig.base.json`, so this is now error TS7027 in every package.
- **Follow-ups:** 1.5c creator shell.

## 2026-12-02 — 1.5c Creator shell

- **Item:** 1.5 (third of three PRs); 1.5 is done.
- **Change:** PR (this branch, `feat/1.5c-creator-shell`).
- **Built:**
  - `packages/ui`:
    - `AppShell`: skip link, topbar, sidebar and main. Below `lg` the sidebar moves into a drawer opened by a "Menu" button (Radix Dialog; WCAG 1.4.10 reflow). Following a link or widening the window past `lg` closes it. Below `sm` the search moves from the topbar into the drawer.
    - `SidebarNav`: the "create" action, groups as lists named by their labels, `aria-current` (`page`, or `true` for a page inside a section), and an empty usage slot.
    - `TopbarSearch`: a search landmark that sends `q` with GET.
  - `apps/web`:
    - the creator panel under `/admin` with the shell, per mockup `Main`;
    - `requireSession()`: the session check in the admin layout and on every page, with a redirect to `/login?callbackURL=…`; `proxy.ts` passes the requested path (ADR 0012);
    - a catch-all 404 page inside the shell for sections not built yet;
    - help links to `HELP_URL` (default: the project's README; a malformed value falls back to it with a warning);
    - a dashboard greeting; the rest of the dashboard comes in 1.7;
    - `web.shell`, `web.dashboard` and `web.notFound` messages in PL and EN, and a `%s · OpenEduro` page title template.
  - ADR 0012: creator panel routes and session checks.
- **Review** (`typescript-reviewer` and `security-reviewer`):
  - **Security:** no critical, high or medium findings; the open-redirect and header-spoofing paths were checked and found safe. The low findings were fixed: `requireSession()` on pages, a `HELP_URL` fallback. A third, that `_rsc` could leak into the callback, turned out not to happen: Next.js strips `_rsc` before `proxy.ts`. An e2e test now guards it.
  - **Fixed:**
    - HIGH: a drawer left open while widening the window kept the whole page inert (Radix modal), so it now closes past `lg`;
    - MEDIUM: the dashboard was marked current on panel pages without a menu item (`/admin/account`); a menu item that is the root of others now only matches exactly;
    - LOW: the search field was unusably narrow at 320 px (now in the drawer below `sm`); initials of names with characters outside the BMP.
  - **Accepted:** the avatar link is named "Moje konto: Anna Kowalska" (as in the mockup) while it shows the initials "AK"; the initials are treated as a graphic (`aria-hidden`).
- **Tests:**
  - `packages/ui/test/shell.test.tsx`: 8 cases, written first and seen failing (38 in the package). They include unique ids when the menu is rendered twice (sidebar and drawer), a gap found while writing it.
  - `apps/web/e2e/creator-shell.spec.ts` (10 tests):
    - redirect without a session, keeping the path;
    - axe with no WCAG 2.2 AA violations in light and dark mode, and with the drawer open;
    - Tab order: skip link, topbar, menu;
    - `aria-current`;
    - navigation without a page reload, the 404 page inside the shell with HTTP 404;
    - search;
    - the drawer by keyboard;
    - 320 px without sideways scrolling, with the search in the drawer;
    - widening the window with the drawer open;
    - no `_rsc` in the callback.

    The first specs were written before the app code, but first ran after it. The review tests were seen failing first.

  - Shared e2e helpers in `apps/web/e2e/support.ts` (`clientIp`, moved from `auth.spec.ts`, and `signInAsAnna`).
  - Manual: `docs/test-cases/1.5c-creator-shell.md`.
- **Deviations:**
  - The mockup has no layout for narrow screens; the drawer was added for WCAG reflow (approved in the plan).
  - `lucide-react` is now also a dependency of `apps/web` (for the help icon); same licence as in `@openeduro/ui`.
- **Follow-ups:**
  - login screen and the `callbackURL` check (1.2b);
  - dashboard content, `Account` and `SearchResults` (1.7);
  - the usage slot's extension mechanism (1.8).

## 2026-12-03 — 1.2b Auth screens

- **Item:** 1.2b; with 1.2a, PLAN item 1.2 is done.
- **Change:** PR (this branch, `feat/1.2b-auth-screens`).
- **Built:**
  - `apps/web/app/(auth)/`: `/login`, `/register`, `/forgot-password` and `/new-password` per the mockups, in one layout (the product mark above a card).
    - The forms post to `/api/auth/*` from the browser, not through server actions, so Better Auth's rate limits and origin checks apply (ADR 0013).
    - Field errors appear after the first submit and then follow the input; the first invalid field gets the focus, and so do success messages. Server answers become a notice (wrong password, the 5-attempt pause with the minutes left, unconfirmed address, unexpected error) or a field error ("account already exists").
    - Login: "Zapamiętaj mnie" (`rememberMe`); `callbackURL` checked again (panel paths only, then `isSafeRedirect`, ADR 0012); signed-in users go straight to the panel; notices for `?verified=1`, a bad verification link and Google's `account_not_linked`.
    - Register: name counter, password hint and strength meter. NewPassword: the expired-link variant, from the URL or from the reset answer.
    - "Kontynuuj z Google" only when Google is configured.
    - `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY` on the four pages (`next.config.ts`), a 1.2a follow-up.
    - `web.auth` messages in PL and EN.
  - `apps/web/lib`: `auth-forms.ts` (field rules and answer mapping), `auth-client.ts` (`postAuth`), `login-callback.ts`; Vitest set up in `apps/web` for these pure helpers.
  - `packages/auth`:
    - `passwordStrength()` and `isEmailAddress()`, and a browser-safe `@openeduro/auth/rules` export;
    - sign-up no longer requires the terms and no longer writes `termsAcceptedAt`; a sign-in with the right password to an unconfirmed account sends a new link (`sendOnSignIn`); Google never joins an existing account on its own (`disableImplicitLinking`).
  - `packages/ui`: `Alert` (errors `role="alert"`, other messages `role="status"`) and a `FormField` `aside` slot for the counter.
  - ADR 0013 (supersedes the terms rule and the Google follow-up of ADR 0009). PLAN Phase 3 gained the creator's legal links and the students' marketing consent (developer's decision).
- **Review** (`typescript-reviewer` and `security-reviewer`):
  - **Security:** no critical or high findings; open redirects, enumeration, XSS, origin checks, the header pattern and the client bundle were checked and found safe.
    - Fixed: the Google linking test now also checks that no account row is created.
    - Accepted: the reset token stays in the address bar and history until used. It works once and for 1 hour; removing it from the URL would make a refresh show "link expired" for a valid link.
  - **TypeScript, fixed:**
    - HIGH: an empty success body left the Google button disabled for good; the strength meter rated short passwords as good, as the mockup did ("aB1!"), and now says "za krótkie" below 10 characters;
    - MEDIUM: the focus on the "link sent" message depended on render batching; the double-submit guard now uses a ref; server field errors are cleared on resubmit; only the strength label is a live region; the rate-limit e2e waits for each answer;
    - LOW: `VERIFIED_CALLBACK` moved out of a client module; the Google button resets after Back (bfcache); `aria-busy` on the forms.
  - **Not changed:** `x-forwarded-for` on every page request in e2e (the pages make no cross-origin requests); the Google flag read from the test runner's environment (turbo passes the same variables to the server).
  - **`/code-review`, fixed:**
    - a `callbackURL` with dot segments (`/admin/../new-password?token=…`) passed the panel-only rule; the path is now checked as the browser resolves it;
    - the login form could be sent again while the browser was already leaving after a successful sign-in;
    - a signed-in user opening a link with a notice (e.g. another account's verification link) was sent to the panel without it;
    - a failed Google sign-in lost the `callbackURL`;
    - a double click on "Kontynuuj z Google" could start two flows;
    - the name counter and limit counted spaces that the form trims before sending.
  - **`/code-review`, not changed:** the product name "OpenEduro" is not translated (allowed by the lint rule, as in the shell).
- **Tests:**
  - `packages/auth`: `rules.test.ts` (new) and `auth.test.ts`: sign-up without terms, a new verification link only after the right password, no implicit Google linking (through `handleOAuthUserInfo`); 98 cases in the package, the new ones written first and seen failing.
  - `apps/web`: `lib/auth-forms.test.ts` and `lib/login-callback.test.ts` (50 cases), written first and seen failing (the review cases too).
  - `packages/ui`: `Alert` and the `FormField` aside (40 cases in the package), seen failing first.
  - `apps/web/e2e/auth-screens.spec.ts` (15 tests), seen failing before the screens existed; the review added focus checks on the success messages and a notice for signed-in users:
    - sign up → email → confirm → sign in → reset → a reused reset link;
    - field errors and focus; an existing account; the 5-attempt pause; an unconfirmed address;
    - the kept `callbackURL` and a refused foreign one; signed-in users sent to the panel;
    - the same answer for unknown addresses; notices from the URL; the Google button only when configured;
    - security headers; keyboard sign-in with "Zapamiętaj mnie" (a persistent cookie, a session cookie without it);
    - axe with no WCAG 2.2 AA violations on every screen and on the error state, in light and dark mode.
  - `auth.spec.ts` no longer sends `acceptTerms`; `emailedLink` moved to `support.ts`.
  - Manual: `docs/test-cases/1.2b-auth-screens.md` TC-1.2b-01 … 11; the 1.2a and 1.5c cases updated for ADR 0013 and the login screen.
- **Deviations:**
  - From the mockups (developer's decisions, ADR 0013): no pricing subtitle, no terms or newsletter checkboxes, no "Dalej →" after sign-up (onboarding arrives in 1.6), no address under the NewPassword title.
  - The strength meter keeps the mockup's five levels (the plan said three) and says "za krótkie" below 10 characters; Polish letters count as letters, not symbols.
  - No "send the link again" button; signing in sends a new link instead (ADR 0013).
  - No error summary or sticky save bar (the `CLAUDE.md` form rule for panel forms): the auth mockups show short single-card forms with inline errors only, and the approved plan kept them so; the first invalid field gets the focus instead.
  - The 1.2a follow-ups "ask Google users to accept the terms" and "drop the password when Google is linked" are replaced by ADR 0013.
- **Follow-ups:**
  - 1.6: who may create a creator account (one organization per installation in the open-source app).
  - 1.7: linking Google on purpose from the account screen.
  - Later: a per-address limit for reset and verification emails (from 1.2a); it also covers someone who registered another person's address and signs in repeatedly to resend the link.
  - A CSP with `frame-ancestors 'none'` when the app gets one.
  - Phase 3: the creator's legal links and the students' marketing consent (PLAN).

## 2026-12-03 — 1.6a Platform and onboarding wizard

- **Item:** 1.6a (PLAN item 1.6 split into 1.6a and 1.6b; payments, the first course, the logo and subdomain resolution moved to the phases of their modules; developer's decisions, ADR 0014).
- **Change:** PR (this branch, `feat/1.6a-onboarding`).
- **Built:**
  - `modules/organization` (the first module in `modules/`): `organization_profile` (about-you answers, default language, currency, time zone) with tenant RLS; `getProfile`, `saveAbout`, `saveLocaleSettings`, `isSetUp` with zod schemas; a browser-safe `./rules` export.
  - `packages/auth`:
    - platform rules (names of 2–60 characters without control or direction-override characters, addresses of 3–32 characters, reserved addresses) on every path, including the HTTP API;
    - `organizationPolicy`, an extension point with the open-source default `onePlatformPerInstallation`, wired into Better Auth's `allowUserToCreateOrganization`; `canCreateOrganization` and `canManageOrganization`;
    - deleting an organization over the API is disabled, and `logo` and `metadata` are refused until they are used.
  - `apps/web`:
    - the wizard at `/admin/onboarding` outside the shell (the shell moved into `app/admin/(panel)`): O Tobie (optional) → Twoja platforma → Język i waluta → Gotowe, with progress, the step list, an error summary, focus on each new step's heading, resuming at the first unsaved required step, and sign-out;
    - `requirePlatform()` in the panel's layout and pages; the "this installation already has a platform" and "not ready yet" views;
    - `PLATFORM_DOMAIN` for the domain after the address; `web.onboarding` messages in PL and EN.
  - `packages/app`: the module is installed; the seed completes Akademia Anny's onboarding when it is incomplete; `e2e:reset-fresh` for the e2e installation.
  - `packages/ui`: `ErrorSummary` links are 24 px targets (WCAG 2.2, 2.5.8), found by axe on the wizard.
  - E2E infrastructure: `scripts/ci/local.sh` migrates a second, empty database (`openeduro_e2e_fresh`) on every run, and Playwright starts a second server for `e2e/fresh-install/`.
  - ADR 0014.
- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`):
  - **Security, fixed:**
    - HIGH: any member could change the platform's settings through the server actions; they now need `organization:update` (owner or admin);
    - MEDIUM: an owner could delete the platform over the API, orphaning its data and freeing the installation for another one; `logo` and `metadata` went unchecked;
    - LOW: control and direction-override characters in names; a failed save of the answers after the platform was created threw instead of answering.
  - **TypeScript, fixed:**
    - HIGH: after resuming, going back to the platform step saved default "about you" answers the creator never gave, also after a skip;
    - MEDIUM: the checkbox group's error is now on the boxes (`aria-invalid`, `aria-describedby`); a test keeps the browser checks and the server schema in agreement.
  - **`/code-review`, fixed:** members of an unfinished platform, and removed members, got a form they could not save or a server error (now a "not ready yet" view); the e2e reset could reach another server than the migration; sign-out ignored a failed request; re-seeding overwrote the demo platform's settings.
  - **Accepted:**
    - two people creating the very first platform at the same moment could both pass the count (recorded in ADR 0014; a database guard would also bind the hosted edition);
    - names sent straight to the API keep surrounding spaces (the wizard trims them).
- **Tests:**
  - `modules/organization/test/profile.test.ts` (10), `packages/auth` (131 in the package, including `organization-policy.test.ts` on a fresh database and the review cases), `apps/web` unit tests (78). The unit and integration tests were written first and seen failing.
  - `apps/web/e2e/fresh-install/onboarding.spec.ts` (2 tests, serial, on the empty installation):
    - the whole wizard with a skipped step, validation and the error summary, reserved and malformed addresses, resuming, Back with saved values, "Gotowe", the dashboard, no wizard after setup;
    - a second creator blocked, also over the HTTP API, and sign-out;
    - axe with no WCAG 2.2 AA violations in light and dark mode on every step and on the error state.

    These e2e tests were written after the wizard. They first ran against it and found the `ErrorSummary` target size, a too-broad role query and colour transitions measured mid-way.

  - `auth-screens.spec.ts`: after signing in, a new account now lands on onboarding (the main e2e installation already has a platform).
  - Manual: `docs/test-cases/1.6a-onboarding.md` TC-1.6a-01 … 08.
- **Deviations:**
  - From the mockups (ADR 0014): no brand, invoice, payments or first-course steps yet ("Krok X z 3"); no "14 dni planu Growth"; no "Otwórz kurs" on "Gotowe"; time zones by their IANA names.
  - From the plan: the e2e specs were not written before the screens.
- **Follow-ups:**
  - 1.6b: brand and invoice data steps, the "Dokończ konfigurację" list.
  - Phase 2: subdomain resolution, the first-course step, the logo. Phase 3: the payments step.
  - Phase 7 (team): check membership on every panel request, and give invited members an active organization.
  - `/organization/check-slug` does not know the reserved addresses; the wizard does not use it.

## 2026-12-03 — 1.6b Brand, invoice data and the setup list

- **Item:** 1.6b; with 1.6a, PLAN item 1.6 is done.
- **Change:** PR (this branch, `feat/1.6b-brand-invoice-setup-list`).
- **Built:**
  - `modules/organization`:
    - migration `Migration20261203120000OrganizationBrandAndSeller`: the brand colour and the setup list's "hidden" mark on the profile, and `organization_seller` with tenant RLS;
    - `saveBrand` (a #RRGGBB colour with at least 4.5:1 contrast to white text, WCAG), `saveSeller` / `getSeller` (other modules, e.g. invoicing, read the seller through it), `setupTasks`, `hideSetupList`;
    - rules shared with the browser: the WCAG contrast with white, the NIP check digit (spaces and dashes removed, all zeros refused).
  - Seller types: sole trader, company, and a private person selling as unregistered activity (no NIP, always exempt from VAT, no PESEL collected; developer's decision).
  - `apps/web`:
    - the wizard has five steps: O Tobie → Twoja platforma → Marka → Język i waluta → Dane do faktur → Gotowe;
    - "Marka" has swatches, the live contrast line and a student-page preview; "Dane do faktur" has the three seller types with their notes; "Gotowe" lists what is left;
    - the dashboard's "Dokończ konfigurację · X z 2" (owners and admins), with progress, "Ukryj" remembered for the platform, and tasks that open their step on its own (`/admin/onboarding?step=brand|invoice`) until settings screens exist;
    - PL/EN messages.
  - Seed: Akademia Anny gets a brand colour and no invoice data, so the demo shows the list.
  - PLAN: receipts, the sales record and the revenue-limit warning for private sellers (Phase 3); a legal open item for unregistered activity.
- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical or high findings.
  - **Fixed:**
    - the setup list showed to members who cannot act on it;
    - after resuming, an optional step that was never saved read as done;
    - switching a saved private seller to a business kept "exempt" as a VAT status nobody chose;
    - the server actions failed on non-text input;
    - database failures in the new actions now give a generic answer;
    - a stored brand colour is checked again when read (it ends up in inline styles);
    - all-zero NIPs are refused.
  - **Not changed:**
    - the contrast shown is rounded down, so a failing colour never reads as 4,50:1;
    - the preview's white text is a raw colour because the contrast is measured against white;
    - one extra query per wizard visit.
- **Tests:**
  - `modules/organization`: `rules.test.ts` and `seller.test.ts`, 40 cases in the module, including the isolation of `organization_seller`.
  - `apps/web` unit tests: 90 cases, including checks that the browser and the server schema agree for the seller.

  Both were written first and seen failing.
  - `apps/web/e2e/fresh-install/onboarding.spec.ts`, rewritten first and seen failing:
    - five steps, the contrast error and a swatch, resuming with saved answers, the private-seller note, skipping the invoice data;
    - "Gotowe" with the list; the dashboard's "1 z 2" with the task link; "Ukryj" surviving a reload;
    - the invoice step on its own with a wrong NIP, then saving back to the dashboard;
    - axe in light and dark mode on every new screen.
  - Manual: `docs/test-cases/1.6b-brand-invoice-setup-list.md` TC-1.6b-01 … 06.

- **Deviations:**
  - From the mockups (ADR 0014):
    - no logo;
    - the preview shows the button but not a brand-coloured link (a link's contrast on dark backgrounds is not checked);
    - the list has the two tasks this module owns.
  - A third seller type that the mockup does not have.
- **Follow-ups:**
  - 1.7 DataPrivacy: deleting a platform's data must include `organization_seller` (a private seller's name and address).
  - Phase 3: receipts and the sales record for private sellers; foreign sellers (EU VAT).
  - Phase 4: `SettingsBrand` replaces the single-step brand page.
  - Phase 3: invoice settings replace the single-step invoice page.

## 2026-12-03 — 1.7 Dashboard and account

- **Item:** 1.7 (one PR, developer's decision).
- **Change:** PR (this branch, `feat/1.7-dashboard-account`).
- **Built:**
  - `packages/auth`:
    - the panel language on the user (`locale`, checked on every path), email change (link to the new address, notice to the old one), `twoFactor` (TOTP, 10 backup codes);
    - `listUserSessions` (server-side, no tokens; the current session first, then the 20 newest), `deletePlatformAccounts`, `canDeleteOrganization` (owner only).
  - `packages/platform`: `bus.emit(…, { startAfter })` for delayed jobs, `JobOptions.retryBackoff`, `deleteTenantData` (every installed entity with a `tenant_id`).
  - `modules/organization`: migration `Migration20261203130000OrganizationDeletion` (`deletion_due_at`), `scheduleDeletion` / `cancelDeletion`, the `organization.deletion-scheduled` event, `exportOrganizationData`.
  - `packages/app`: the `platform-deletion` module, a delayed job that deletes the platform 30 days after it was scheduled (ADR 0015).
  - `packages/testing`: `totpCode` / `totpSecretOf` for tests.
  - `apps/web`:
    - "Moje konto": profile with counter, panel language, theme (cookie, `.light`/`.dark` on `<html>`), password change (other devices signed out), email change, two-step verification (password → QR code and key → code → backup codes; turning it off takes the password), Google link/unlink when Google is configured, sessions with "Wyloguj inne urządzenia", sign out;
    - `/login/two-factor`: the code or a backup code after the password;
    - the dashboard: date and platform, four KPI tiles (zero values, "—"), empty "Do zrobienia", "Ostatnie zamówienia", "Twoje kursy";
    - `/admin/search` with its empty states and the "/" shortcut (with an off switch on the account screen, WCAG 2.1.4);
    - "Ustawienia" → "Dane i RODO": JSON export (owners and admins), the owner's deletion form, the scheduled state with "Anuluj usunięcie"; while a deletion is scheduled the rest of the panel (onboarding included) leads there;
    - `X-Frame-Options: DENY` for `/admin/*` and `/login/two-factor`;
    - `qrcode` (MIT) dependency.
  - ADR 0015.
- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical findings.
  - **Fixed:**
    - a retry after a half-finished account deletion could miss users (the organization now goes last);
    - retries of the deletion job grew to months (pg-boss backoff; now hourly for a day);
    - a worker clock slightly behind could turn the job into a no-op (5-minute tolerance);
    - saving the name alone stored the select's language for users without one;
    - scheduling again moved the date (now kept); cancelling with nothing scheduled is a no-op;
    - the onboarding steps and unknown panel paths stayed open during a scheduled deletion;
    - sign-up accepted any `locale`;
    - typing in a field hid its own validation error;
    - a failure saving the theme lost what was already saved;
    - focus moves through the 2FA steps; codes typed as "123 456" work;
    - the result parameters (`?email=changed`, `?google=failed`) are removed from the address after showing;
    - the "/" shortcut ignores a hidden search field;
    - the hosted edition builds `platformDeletionModule` over its own module list (documented, exported).
  - **Found while testing:** Better Auth's session listing stops at 100 sessions, so the current one could be missing; the JSON export moved from a route handler to a server action, because route handlers are bundled apart from the pages and the shared ORM did not know their entity classes.
  - **Not changed (follow-ups):**
    - Google sign-in does not ask for the TOTP code (Better Auth only checks it after a password); the 2FA section says so and recommends Google's own 2-step verification;
    - no email to the owner when a deletion is scheduled or cancelled, and no re-entry of the password for it;
    - the old address is told about an email change but cannot cancel it;
    - `deleteTenantData` relies on the `tenantId` property name (all tenant entities use `tenantProperties`).
- **Tests:**
  - `packages/auth`: `account.test.ts` (language, email change, 2FA with TOTP and a backup code used once, sessions incl. more than 100, platform accounts) and the owner-only permission in `auth.test.ts`; 139 cases in the package.
  - `packages/platform`: delayed emit (`start_after`), `deleteTenantData`; `modules/organization`: `deletion.test.ts`; `packages/app`: `platform-deletion.test.ts` (due, cancelled, not due, clock tolerance, retries, a retry after a partial run).
  - `apps/web` unit tests: account and privacy form rules, 2FA sign-in answers, theme, shortcut, user agent; 121 cases.

  All were written first and seen failing.
  - E2E:
    - `apps/web/e2e/dashboard-account.spec.ts` (Anna, read-only): dashboard, "/" and search, account screen with errors, theme and shortcut cookies, export and the guarded deletion form, axe in light and dark mode;
    - `apps/web/e2e/fresh-install/onboarding.spec.ts`, extended for the platform's owner: name and language (the panel switches to English), password, sessions of a second device, email change through Mailpit with the notice to the old address, 2FA with a wrong and a right code, sign-in with a TOTP code and with a backup code, turning it off, scheduling and cancelling the deletion with the closed panel and the export;
    - `e2e/support.ts`: `expectAccessible`, `emailedSubject` and `hydrated` (a click before React hydrates is lost).
  - Manual: `docs/test-cases/1.7-dashboard-account.md` TC-1.7-01 … 12.

- **Deviations:**
  - From the mockups (developer's decisions): no "Zobacz swoją stronę", no plan or usage block, no CTAs to missing sections; settings list only "Dane i RODO"; JSON instead of the ZIP export; no DPA or "data in the EU" text; no "Miejsce" column in sessions; the 2FA sign-in screen has no mockup.
  - Added: the theme select and the "/" shortcut switch on the account screen.
- **Follow-ups:**
  - Phase 2: the search contract with the first searchable module; the student area treats a platform with a scheduled deletion as closed.
  - Phase 3: payments cancel students' subscriptions when a deletion is scheduled.
  - Phase 7: the full ZIP export and import.
  - The 1.6b follow-up (`organization_seller` in the deletion) is covered by `deleteTenantData`.

## 2026-12-03 — 1.7b Account follow-ups: Google 2FA and deletion notices

- **Item:** 1.7b (developer's decisions after the 1.7 review: "2FA także przy Google", an email when the deletion is requested or cancelled).
- **Change:** PR (this branch, `feat/1.7b-google-2fa-deletion-notices`).
- **Built:**
  - `packages/auth`:
    - `requireSecondFactorAfterSocialSignIn`: after a Google callback for someone with 2FA on, the new session is removed and the plugin's pending second step is started, then the browser goes to `/login/two-factor` (ADR 0016); `twoFactorCookieMaxAge` set to the same 10 minutes;
    - sign-in with a Google id token is refused (`ID_TOKEN_SIGN_IN_DISABLED`);
    - `auth.sendDeletionNotice()`: emails every owner (not admins or members) in their panel language, with the due time in the platform's time zone and a link to "Dane i RODO"; templates `deletionScheduled` / `deletionCancelled` in PL and EN;
    - `authEmail` passes the values to the subject too.
  - `modules/organization`: the events `organization.deletion-scheduled` (at once), `organization.deletion-due` (delayed) and `organization.deletion-cancelled`, without payloads (ADR 0017, superseding the event part of ADR 0015).
  - `packages/app`: `platform-deletion` deletes on `deletion-due` and emails the owners on `deletion-scheduled` and `deletion-cancelled`.
  - `apps/web`: the data actions emit the new events; the 2FA section no longer says that Google sign-in skips the code.
  - `packages/config`: `freshInstall.workerCommand` in the Playwright config starts a worker on the fresh database.
  - ADR 0016, ADR 0017.
- **Tests:**
  - `packages/auth/test/google-two-factor.test.ts`: the real OAuth callback with Google's token endpoint replaced: code screen instead of a session, the code then signs in, the 5-attempt limit, no 2FA → straight in, linking unaffected, id token refused.
  - `packages/auth/test/account.test.ts`: notices go to every owner in their language and time zone, not to admins or members.
  - `packages/auth/test/account.test.ts` also: one failed send does not stop the others and the error has no address; an unknown time zone falls back to UTC.
  - `packages/app/test/platform-deletion.test.ts`: the deletion runs on `deletion-due`; the notice jobs email the owner; no notice for a state that changed before the job ran.

  All were written first and seen failing.
  - E2E: `e2e/fresh-install/onboarding.spec.ts` checks both notices in Mailpit, sent by the worker the Playwright config now starts for the fresh installation. Google's own sign-in page cannot be driven by Playwright; the callback is covered by the integration test above and by TC-1.7-13 with a real Google account.
  - Manual: `docs/test-cases/1.7-dashboard-account.md` TC-1.7-09 and 11 updated, TC-1.7-13 added.

- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical findings.
  - **Fixed:**
    - a late or retried notice could contradict a newer state (requested after cancelled); notices now check the current deletion;
    - one failed send stopped the notices to the other owners; all are tried, then the job fails with the SMTP codes only;
    - an unknown time zone would fail every retry; the date falls back to UTC;
    - a failure storing the pending 2FA state now fails the sign-in (the session is already gone);
    - the id-token check refuses any `idToken` key; the redirect target is read with `Headers`;
    - the request event carried the due time; events carry ids only (CLAUDE.md), so the listener reads it from the profile;
    - a test fails when a plugin is added, because a plugin that creates sessions needs the 2FA check (ADR 0016).
  - **Accepted (ADR 0016, 0017):** a retry can send an owner the same notice twice; deletions scheduled before this change (development databases only) must be scheduled again; a plugin that creates sessions another way needs the same 2FA check before it is installed.
- **Deviations:** none from the approved 1.7b plan.
- **Follow-ups:**
  - Still open from 1.7: re-entering the password to schedule the deletion; letting the old address cancel an email change.
  - After updating a database: `pnpm db:migrate` creates the new job queues before the worker starts.

## 2026-12-03 — 1.6b follow-up: onboarding steps match the mockups

- **Item:** 1.6b (developer's report: "Dane do faktur" opened from the setup list looked broken next to `Onboarding5`).
- **Change:** PR (this branch, `fix/1.6-onboarding-layout`).
- **Built:**
  - `apps/web` onboarding: each step is a card (border, 16 px radius, 600 px at most) on the page background. The single step (`?step=`) is centred; the full wizard centres the step list and the card together. "Gotowe" loses its inner border. The NIP field uses tabular figures.
  - `packages/ui`:
    - `FormField` shows the hint under the control, as every mockup does, so fields in a row line up; the counter (`aside`) uses tabular figures.
    - `RadioCards` shows a radio circle (Radix `RadioGroup.Indicator`) and marks the checked card with a primary border and ring instead of the accent fill.
- **Tests:**
  - Unit: `packages/ui/test/composite.test.tsx` checks that the hint follows the field and stays in `aria-describedby`; `primitives.test.tsx` checks that the circle shows in every card and the dot only in the checked one. Both were written first and seen failing.
  - E2E: `e2e/onboarding-layout.spec.ts` (seeded database): the card is centred and at most 600 px wide, NIP and "Status VAT" start on one line with the hint under NIP, the circles are visible, axe passes; at 375 px there is no horizontal scroll and the fields stack. The desktop test failed first (the card was 144 px off centre). `e2e/auth-screens.spec.ts` also checks that the password hint on `/register` sits under the field.
  - Manual: `docs/test-cases/1.6b-brand-invoice-setup-list.md` TC-1.6b-07.
- **Review** (`/code-review`); five nits, no bugs.
  - **Fixed:** below `lg` the full wizard's card and step list are centred too; a disabled radio card no longer changes on hover; the tokens-only test checks `ring-*` colours as well; `FormField`'s `aside` is documented as the counter slot.
  - **Accepted:** the checked radio card has no tinted background any more (border, ring and dot mark it, as in the mockups).
- **Deviations:** the progress bar stays above the steps instead of under the header as in the mockups; the tokens-only test allows the `text-pretty`, `text-balance` and `ring-inset` utilities.
- **Follow-ups:** none.

## 2026-12-03 — 1.8 Usage limits extension point

- **Item:** 1.8. Developer's decision while planning: the open-source app is never limited, and only OpenEduro Cloud limits its own installations. The usage counters and the sidebar usage block moved out of this repository (ADR 0018).
- **Change:** PR (this branch, `feat/1.8-usage-limits`).
- **Built:**
  - `packages/platform` (`usage-limits.ts`):
    - `usageLimits` in `defineModule` (refused unless it is a function); the registry accepts one provider at most and exposes `registry.usageLimits` (undefined in the open-source app);
    - `LimitedCreation` (course, product, community, page, funnel, file, seat): only creations exist as kinds;
    - `usageGate(registry).assertCanCreate(context, kind, count = 1)` and `assertCanCreate(context, 'file', bytes)` with the size required by type. It asks nothing without a provider or for an empty file. Before asking a provider it checks that the context is the transaction's tenant. It throws `UsageLimitReached { kind, amount, used, limit }` on a refusal and `RangeError` for an amount that is not a whole number of 0 or more;
    - the transaction-tenant check of `bus.emit` moved to `module.ts` and is shared with the gate.
  - ADR 0018; ADR 0012's usage slot sentence now points to it. CLAUDE.md invariants 1 and 9 say how modules use the gate. PLAN 1.8 rewritten; Phase 7 Team asks the extension point for seats and sets Better Auth's default caps.
- **Tests:**
  - `packages/platform/test/usage-limits.test.ts`:
    - without a provider: any amount is allowed without touching the database; bad amounts are refused;
    - type checks (run by `pnpm typecheck`): kinds that are not creations, and a file without its size, do not compile;
    - with a provider of two per tenant, counting through the notes module's public `countNotes`: it is asked before each creation (0, 1, 2 existing notes) and the third creation is refused with nothing saved;
    - the provider gets the creating tenant; a context for another tenant than the transaction's, or with no transaction, is refused before the provider is asked;
    - a file's size is passed and an empty file asks nothing;
    - a second provider, and a provider that is not a function, are refused.
  - `packages/app/test/installed.test.ts`: the installed open-source modules provide no limits.

  All were written first and seen failing, except the check that a provider must be a function, written right after its code during the review.
  - E2E: nothing changes in the browser. The whole Playwright suite runs the app with no limits.
  - Manual: `docs/test-cases/1.8-usage-limits.md` TC-1.8-01 and 02.

- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical or high findings.
  - **Fixed:**
    - a file's size defaulted to 1 byte, so a module that forgot it would let any file pass; an empty file was refused in every edition;
    - the provider trusted `context.tenantId` without checking it against the transaction;
    - the tests did not prove that the check runs before the creation, or which tenant the provider gets; the test provider read another module's table;
    - `UsageLimitReached` lacked the requested amount; a non-function `usageLimits` was quietly ignored;
    - ADR 0018 claimed the compiler makes sure no creation path forgets the gate; that is a review rule.
  - **Accepted:** two creations at the same moment can both pass a limit (the provider can lock); `instanceof UsageLimitReached` needs one copy of `@openeduro/platform` in the hosted edition.
- **Deviations:** the counters (active students, courses, products, communities, pages, funnels, watch hours, storage, seats) are not built here. The hosted edition counts through the modules' public functions; watch hours stay with the video module (ADR 0007).
- **Follow-ups:**
  - Phase 2 on: every function that creates a limited thing takes the `UsageGate` and awaits it, and its action handles `UsageLimitReached` (mockup `CourseList`); a read-only usage question for lists; a refusing gate for module tests; type-aware `no-floating-promises` lint.
  - Phase 7 Team: invitations ask for a `seat`; Better Auth's default caps (100 members, 100 pending invitations per organization) are set for the open-source app.

## 2026-12-03 — 1.9 Puck prototype

- **Item:** 1.9. Developer's decisions while planning: the search engine needs (semantic HTML, the page's title and description, no editor code on the public page) and measurements were added.
- **Change:** PR (this branch, `feat/1.9-puck-prototype`).
- **Built:**
  - `@puckeditor/core` 0.24.2, pinned exactly; its CLI (a canary at "latest", used only by its `bin`) left out with a pnpm override.
  - `apps/web/lib/responsive-values.ts`: per-device values (`{ desktop, tablet?, mobile? }`, the phone inherits the tablet, the tablet the desktop), the device of an editor width, and CSS custom properties from checked numbers and keywords only.
  - `apps/web/lib/page-content.ts`: safe links, text, heading levels, and the page's title and description.
  - `apps/web/app/dev/builder` (behind `ENABLE_UI_SHOWCASE`, like `/dev/ui`):
    - the editor at `/dev/builder`, with the mockup's three devices as viewports, a per-device field (font size, alignment, section padding, columns), Puck's interface in PL and EN, and an accessible Publish that shows the JSON;
    - the server render at `/dev/builder/render` (`@puckeditor/core/rsc`): one stylesheet with media queries, `<main>`, `<section>`, real links, metadata from the JSON;
    - `renderConfig` (no client code) apart from `editorConfig` (fields), so the public page ships none of the editor.
  - ADR 0019 with the result and the measurements.
- **Tests:**
  - `apps/web/lib/responsive-values.test.ts` and `page-content.test.ts`: inheritance, overrides, widths, sanitizing (also arrays, missing sides, the limits), CSS variables; links (incl. `javascript:`, `//`, `/\` and tabs or line breaks), headings, text, metadata.
  - `apps/web/e2e/page-builder.spec.ts`:
    - the rendered page without JavaScript at 1280, 1024, 1023, 800, 768, 767 and 390 px;
    - title, description, `<main>`, one h1, the link and axe;
    - no editor code on the rendered page (checked against the editor, which has it);
    - the editor: override on the phone, inherit and restore on the tablet with the keyboard, publish with the keyboard and the focus back after closing, a number out of range brought back, alignment with the arrow keys, axe on the fields, also with an error.

  The unit tests and the first specs were written first and seen failing; the review's tests too.
  - Manual: `docs/test-cases/1.9-puck-prototype.md` TC-1.9-01 … 06.

- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical or high security findings.
  - **Fixed:**
    - a path with a tab or line break (`/\t/evil.example`) passed the link check as a path on the site;
    - typing 250 saved 25 on the way; a heading's field showed 16 when the page rendered 32;
    - the focus was lost after closing the JSON dialog and after "Przywróć dziedziczenie"; a padding error was read as part of the field's name;
    - line breaks of a text disappeared; a button without a valid address rendered as a dead button;
    - the check for editor code could pass without reading every script; casts in the field were replaced by typed controls;
    - the metadata of the render route ignored the showcase switch.
  - **Accepted (ADR 0019):** the page's structure is not validated yet (the pages module does it); Puck's editor still inserts and moves blocks only by dragging, and has the other axe findings; both are Phase 4 conditions, on a route that only tests use.
- **Deviations:** none from the approved 1.9 plan, beyond the search engine additions approved while planning.
- **Follow-ups (Phase 4, ADR 0019):** non-drag insert and move and the other editor accessibility gaps; structure validation on save; a minimal public layout with the page's `lang`; canonical, Open Graph, JSON-LD, sitemap, images with `alt` and dimensions; a favicon for the app.

## 2026-12-03 — Form errors: no summary, the first invalid field takes the focus

- **Item:** the form rule of 1.5b, in the forms of 1.6a, 1.6b and 1.7. Developer's decision: errors already sit under their fields, so the summary above the form goes, and a failed save takes the user to the first invalid field, as React Hook Form's `shouldFocusError` does. React Hook Form itself is not added: the developer chose one shared hook over rewriting the forms.
- **Change:** PR (this branch, `fix/form-error-focus`).
- **Built:**
  - `packages/ui`: `useFocusFirstInvalid()` (`focus-first-invalid.ts`). After the render that shows the errors, it scrolls the form's first `aria-invalid` control (in page order) to the middle of the screen, clear of the sticky bars, and focuses it. `ErrorSummary` is removed.
  - `apps/web`: the account, deletion and onboarding forms and the `/dev/ui` dialog use it, for client validation and for field errors from the server; the account form's own focus-by-id effect is gone. The messages `web.showcase.errorSummary`, `web.onboarding.summary`, `web.account.summary` and `web.privacy.summary` are removed in PL and EN. Errors that belong to no field stay an alert above the form.
  - CLAUDE.md: the form rule says so.
- **Tests:**
  - `packages/ui/test/composite.test.tsx`: the first invalid field in page order takes the focus and is scrolled to the middle; valid fields and invalid controls outside the form are skipped; the focus comes back after each failed save; nothing moves without errors; a field error is linked to its field with no alert. Written first and seen failing.
  - E2E: `ui-composite.spec.ts` (the dialog), `dashboard-account.spec.ts` (account, with the focused field in the viewport; deletion) and `fresh-install/onboarding.spec.ts` ("O Tobie", "Twoja platforma", account): the first invalid field is focused and the page shows no alert.
  - Manual: TC-1.5b-01, TC-1.6a-03 and 05, TC-1.6b-02, TC-1.7-03, 11 and 12 updated.
- **Deviations:** the sign-in forms (1.2b) keep their own focus code in `form-kit.tsx`: they never had a summary and already focus the first invalid field.
- **Follow-ups:** none.

## 2026-12-03 — 1.10 B1 Builder style foundation

- **Item:** 1.10, stage B1 (new PLAN item, developer's decisions after an audit of the 1.9 builder: grow it in `/dev` before Phase 2; five fixed devices; states; CSS levels A, B and C; hiding with a warning; classes in B4).
- **Change:** PR (this branch, `feat/1.10-b1-builder-styles`).
- **Built:**
  - `apps/web/lib/page-styles`:
    - `devices` (five devices and their inheritance, editor widths, media queries, states);
    - `values` (lengths with units and ranges, four sides, hex and theme colours, typed `rgb()`/`hsl()` read as hex);
    - `properties` (the registry: font size, alignment, padding, columns, text and background colour, display);
    - `model` (sanitizing, the value in effect per device and state, editing, contrast);
    - `compile` (one unlayered stylesheet per page keyed by `data-oe-id`).
  - `apps/web/app/dev/builder`:
    - blocks with `styles` and `data-oe-id`, and a base look with `:where()`;
    - the render route puts the compiled stylesheet in the head;
    - the editor:
      - five viewports, opening on Desktop;
      - a "Stan elementu" switch for a selected block;
      - a styles field per block (number with unit, alignment radios, four sides, columns, theme or typed colour, visibility);
      - inherited-from notes, "Przywróć dziedziczenie", the contrast and hiding warnings;
      - the stylesheet compiled into the preview's head.
    - The sample page was migrated to `styles`.
  - Removed: `lib/responsive-values.ts` and `responsive-field.tsx` (ADR 0019's inline custom properties).
  - `zod` added to `apps/web` (already used in the monorepo).
  - ADR 0020; ADR 0019 marked as partly superseded; PLAN 1.10 with stages B1–B4.
- **Tests:**
  - `apps/web/lib/page-styles/*.test.ts` (80 cases):
    - inheritance in both directions, editor widths at every boundary;
    - value grammars (accepted and refused);
    - the cascade per state;
    - editing and pruning, sanitizing (`__proto__`, unknown devices, states and properties);
    - contrast with the base look and in both themes;
    - the compiled order (state by state, devices within a state), nested blocks, repeated ids, the stylesheet's name;
    - injection through ids and values, unreadable typed colours, size and depth limits.
  - `apps/web/e2e/page-builder.spec.ts` (20):
    - the rendered page without JavaScript on both sides of 768, 1024, 1280 and 1536 px (font, alignment, padding, columns, the eyebrow hidden only on the phone);
    - the button's hover and keyboard focus;
    - title, landmarks, the stylesheet in the head, axe, no editor code;
    - the editor: inheritance across the five devices, override, restore with the keyboard, publish; the hover state compiled into the preview and the contrast warning, with axe; hiding with its warning; a number out of range and an unreadable colour brought back, with axe in the error state; one side of the padding starting from the base look; alignment with the arrow keys.

  The unit tests and the specs were written first and seen failing.
  - Manual: `docs/test-cases/1.10-builder.md` TC-1.10-01 … 05; the 1.9 file points to it for the editor.

- **Found while testing:** the compiled rules were first planned in `@layer oe-blocks`. In the preview the stylesheet came before the panel's Tailwind layers, so Tailwind's reset won. They are unlayered now, and the base look uses `:where()` (ADR 0020).
- **Review** (`security-reviewer`, `typescript-reviewer`, `/code-review`); no critical or high findings in the B1 code.
  - **Fixed:**
    - a malformed typed `hsl()` gave a stored `#…NaN`; long pasted text could make the colour patterns slow;
    - a value left out of range or unreadable could leave a value from the way, or a new override; the styles from before the edit now come back;
    - one side of an unset padding zeroed the others; values the block does not set now show its base look, and edits start from it;
    - a phone's hover rule could beat the desktop's active rule; the stylesheet now goes state by state, and active falls back to hover;
    - the public stylesheet's fixed name would keep an old or another page's styles;
    - contrast now uses the base look and the worse of the light and dark themes;
    - controls that shared a name ("Jednostka", the colour field, "Przywróć dziedziczenie") are named with their property; errors are announced;
    - focus and active are offered only for the button; a new heading is smaller on the phone again;
    - the limits count everything walked, and a repeated id is written once.
  - **Recorded (ADR 0020):** the conditions for custom CSS in B4 (a parser, rewritten selectors, containment, `url()` and font rules, limits); the editor drops style values it does not know yet; a button follows its parent's alignment until B3.
- **Deviations:** the stylesheet uses no cascade layer (above); a button has no alignment of its own until B3 (ADR 0020); otherwise none from the approved B1 plan.
- **Follow-ups:** B2 elements, B3 style panel and ADR 0019's editor conditions, B4 classes and custom CSS (PLAN 1.10).

## 2026-12-03 — 1.10 B2 Builder elements

- **Item:** 1.10, stage B2 (plan approved by the developer; during the work the developer asked for values to be edited on the page, so text is edited in place, for a colour picker, and for a table edited on the page with sizes per device; each addition approved).
- **Change:** PR (this branch, `feat/1.10-b2-builder-elements`).
- **Built:**
  - `apps/web/lib`:
    - `rich-text.ts`: rich text through htmlparser2 and an allowlist into React elements, or the same as HTML for the editor; shared with lesson bodies later;
    - `icons.ts`: 42 Lucide icons;
    - `page-walk.ts`: one walk over a page (and a copy with mapped props), used by the stylesheet compiler, the heading structure and the editor's cleaned copy;
    - `page-outline.ts`: headings with no-h1, many-h1 and skipped-level warnings;
    - `page-content.ts`: container tags and their names, `h1`–`h6`, link attributes (new tab, `rel`), table data and definition items with limits;
    - `page-styles/properties.ts`: `flexDirection`, `flexWrap`, `justifyContent`, `alignItems`, `gap`;
    - `page-styles/values.ts`: the colour picker's value;
    - `page-styles/properties.ts` and `compile.ts`: a property gives rules on the block or on its parts; `columnWidths` and `rowHeights` per device;
    - `table-edit.ts`: adding and removing rows and columns with their sizes, and setting one size on a device.
  - `apps/web/app/dev/builder`:
    - blocks: Container (replaces Section, Columns and Group), Heading `h1`–`h6`, Text and Quote (rich text), Definition list, Divider, Table, Expandable section, Icon, Button with new tab and `rel`;
    - categories in the block list;
    - text edited in place in the preview;
    - a screen-reader name field, offered for landmarks only, that warns for a navigation;
    - the browser's colour picker next to the HEX field;
    - the editor gets the page with its rich text cleaned;
    - a table scrolls sideways in a focusable box;
    - the table edited on the page (`table-editor.tsx`): cells and caption in place, a toolbar for rows and columns, handles for widths and heights (pointer and keyboard), and number fields in the panel;
    - definition list terms and descriptions edited in place;
    - the heading structure panel;
    - base look for the new elements;
    - the sample page rebuilt with them.
  - `htmlparser2` added to `apps/web` (MIT; its dependencies are BSD-2, an allowed licence).
  - ADR 0022; PLAN B2 checked.
- **Tests:**
  - `apps/web/lib`:
    - rich text: formatting kept, `b`/`i` mapped, links (new tab, unsafe addresses), attributes dropped, dangerous elements dropped with their content, other elements unwrapped, escaped markup, comments, limits;
    - icons;
    - heading structure;
    - page content helpers;
    - layout properties compiled;
    - the walk's limits (blocks and items counted apart) and the mapped copy;
    - the colour picker's value;
    - table editing: rows and columns with their sizes moved on every device, sizes set from the inherited ones;
    - sizes compiled as rules on columns and rows, per device;
    - the blocks rendered by Puck: no rich text field and a script in rich text never rendered, landmark names, icon names, the quote's source, the table's box, the editor's cleaned copy (Vitest now compiles JSX for this).
  - `apps/web/e2e/page-builder.spec.ts` (28):
    - the rendered page without JavaScript: landmarks, the footer navigation, rich text, the table's caption and headers, the definition list, the quote, a hidden decorative icon, the FAQ opening, the grid's gap;
    - in the editor:
      - a container changed to a navigation, with its name warning linked to the field, then to a div without the field;
      - italics in place with the keyboard;
      - a heading edited in place;
      - the second-h1 warning;
      - a colour picked with the colour picker;
      - a table edited on the page: a cell in place, a row and a column added and removed from the toolbar, axe on the toolbar and handles;
      - a column sized with the keyboard, a row by dragging, and the phone's own width from the panel;
    - the public page loads no htmlparser2 (and the editor does);
    - B1's specs unchanged.

  The unit tests and the specs were written first and seen failing.
  - Manual: `docs/test-cases/1.10-builder.md` TC-1.10-06 to 09.

- **Review:** `/code-review`, typescript-reviewer and security-reviewer. Fixed:
  - the editor showed stored rich text as HTML before its editor loaded: it now gets a cleaned copy;
  - a very deep nesting in rich text could crash the page (recursion): the text is now read without recursion;
  - a non-text rich text prop could crash a block: blocks render text props only through `richTextNode` and `inlineTextNode`;
  - nesting a browser would change (a list in a paragraph, a link in a link) is now unwrapped;
  - table rows counted towards the block limit and pushed later blocks out of the stylesheet;
  - `aria-label` on a div, header or footer; tiptap's links opened a new tab with `nofollow`;
  - the table edited on the page (typescript-reviewer): the toolbar keeps the same buttons so the focus stays, the chosen cell stays within the table after an undo, each change is announced, no empty undo steps; sizes only in the normal look and at most 10,000 part rules per page (a crafted page could grow the stylesheet by hundreds of megabytes); handles over the table instead of in its cells, inside the scroll box, main button only, a cut-short drag kept as one step, one undo step per held key; size lists kept within the limit;
  - smaller ones: table cells follow the table's alignment, base padding of the quote and the expandable section in the editor, line breaks in definitions, list bullets in quotes, guards in the panel's summaries, limits shared with the panel, a flaky spec that typed before the rich text editor had loaded.
- **Deviations:** the developer's requests during the work: text edited in place, a colour picker, and a table edited on the page with sizes per device. The developer also asked for almost every CSS property, transitions included: that is B3's panel, next (PLAN updated).
- **Follow-ups:**
  - B3: every CSS group with transitions and transforms; inserting and moving without dragging; the editor's accessibility gaps (ADR 0019); `inline` blocks for children's size.
  - B4: classes and custom CSS.
  - 2.3: lesson bodies through `renderRichText`, with headings and images added to its allowlist.

## 2026-12-04 — 1.10 B3 Builder style panel

- **Item:** 1.10, stage B3 (plan approved by the developer). During the work the developer asked for a box model drawn as in the developer tools, a colour chosen in one row without a HEX field, a table edited with a "−" in a corner and a "+" in the middle of an edge, and a cleaner panel; each request was taken into this item.
- **Change:** PR (this branch, `feat/1.10-b3-style-panel`).
- **Built:**
  - `apps/web/lib/page-styles`:
    - `grammars.ts`: numbers, lengths or keywords, sides of any value, corners, a gap of rows and columns, aspect ratio, shadows, filters, transforms, transitions and gradients; a length typed as text and stepped;
    - the registry split by group (`properties-layout.ts`, `-box.ts`, `-text.ts`, `-visual.ts`, `property-def.ts`), about 60 properties;
    - `keywords.ts`: the keyword properties and their message keys;
    - `compile.ts`: transitions only without reduced motion, at most 50,000 declarations per page;
    - `model.ts`: pasting styles onto another block, the hidden-focus check.
  - `apps/web/lib/block-moves.ts`: where a block is inserted, and its moves, on Puck's zones.
  - `apps/web/app/dev/builder`:
    - `styles/`: the panel's state (device, state, tab, open groups, clipboard, announcements), its inputs and controls, list controls (shadows, transitions, gradient, filters, transforms), the box model, the field header, the groups;
    - `panel-tabs.tsx`: the mockup's tabs, copying and pasting styles;
    - `block-actions.tsx`: moving a block from its action bar, inserting one from the list;
    - `editor-a11y.tsx`: accessible attributes on Puck's markup;
    - `table-editor.tsx`: the corner "−" and edge "+" instead of the toolbar;
    - a wider panel, the light theme in the editor, the colour in one row;
    - the old `style-fields.tsx` removed.
  - `packages/ui`: `Tabs` can be controlled.
  - ADR 0024; PLAN B3 checked.
- **Tests:**
  - `apps/web/lib`:
    - every grammar: accepted and refused values, written CSS (no exponents, no text);
    - every new property's declaration and refused values; one group per property;
    - every label in Polish and English;
    - the stylesheet: transitions behind reduced motion, the declaration limit, stored text never reaching it through the new properties;
    - pasting styles, the hidden focus;
    - inserting and moving: places in and out of containers, an untrusted page.
  - `apps/web/e2e/page-builder-panel.spec.ts` (9):
    - the tabs with the arrow keys, kept for the next block;
    - the box model: typed, stepped, Escape, a wrong value, an automatic margin;
    - a transform, a shadow, a gradient and a transition, with and without reduced motion, and a value per device;
    - the hidden-focus warning;
    - copying styles with the properties left out announced;
    - inserting with Enter and with the "+", moving with the keyboard;
    - axe on the whole editor in the light and the dark theme.
  - `apps/web/e2e/page-builder.spec.ts` (29): B1's and B2's specs moved to the tabs and groups; the table spec rewritten for the corner and edge buttons and their toolbar; a click on a size handle changes nothing; a colour previewed while it is picked and saved once; the typed-colour spec removed with the field.

  The unit tests and the specs were written first and seen failing.
  - Manual: `docs/test-cases/1.10-builder.md` TC-1.10-08 to 15 (08 and 09 updated, 02 and 04 follow the new panel).

- **Review:** `/code-review` with typescript-reviewer and security-reviewer. Security: nothing above low; no stored text reaches the stylesheet, no DOM sink. Fixed:
  - **The developer saw lag while picking a colour.** Every move of the browser's picker changed the page in Puck, which redraws the whole editor and preview. Now only the preview's stylesheet follows the picker, at most once a frame, and the page changes once, when the picker closes. A frame took up to 116 ms before, 20 ms after, in the dev server.
  - A plain click on a size handle stored the measured size: a drag now starts after 3 px.
  - A dragged handle changed the page on every pointer move: now at most once a frame.
  - The table's overlay re-created its observers on every render: now only when the table's shape changes.
  - The table's "+" and "−" buttons were one stop for Tab each (about 60 for a 10×10 table): they are now one toolbar with the arrow keys, Home and End.
  - The buttons stayed shown when the pointer left the preview.
  - A unit could not be chosen over `auto` or `none`.
  - Typing "-" in an optional number (a filter, a transform) cleared it; an unreadable entry is now an error.
  - Enter on a wrong box model side kept a partial value.
  - Removing a shadow, a transition or a gradient colour lost the focus: it goes to "Add".
  - Pasting styles fell back to an empty zone.
  - A field's draft or chosen unit carried over to another block.
  - The stylesheet compiler stopped working out rules once the page's budget was spent.
  - Smaller ones: `aria-pressed` watched as well as `role` on the preview's blocks, a ref set in an effect, not while rendering.
- **Deviations:**
  - The developer's requests during the work (above).
  - Puck's accessibility is fixed with attributes set by `editor-a11y.tsx` instead of a `pnpm patch` (ADR 0024).
  - A colour with transparency can no longer be typed in the panel; a stored one stays valid.
- **Follow-ups:**
  - B4: classes and custom CSS (on "Zaawansowane").
  - Phase 4, public pages: the platform's own layers above `z-index: 100`, or the page's content in its own stacking context (`isolation: isolate`), so a creator's fixed block cannot cover them.
  - Puck upgrades: both builder specs, which cover the markup `editor-a11y.tsx` relies on.

## 2026-12-04 — 1.10 B4 Builder classes and custom CSS

- **Item:** 1.10, stage B4 (plan approved by the developer, with three decisions: css-tree with its data's CC0-1.0 licence allowed, a block's CSS per device, `isolation: isolate` instead of `contain: paint`).
- **Change:** PR (this branch, `feat/1.10-b4-classes-custom-css`).
- **Built:**
  - `apps/web/lib/page-styles`:
    - `custom-css.ts`: the CSS sanitizer on css-tree; allowlists of at-rules, properties (with a syntax check per property) and functions; no `url()`; selectors rewritten for the block (`&`) or the page (`:where(.oe-page)`, the root as `.oe-page`); namespaced keyframes; limits; problems with their lines;
    - `classes.ts`: the page's classes and a block's class ids, checked;
    - `compile.ts`: the page's CSS, then classes before the blocks' own styles, then the blocks' own CSS per device; custom CSS within the page's declaration limit; sanitised results cached by text.
  - `apps/web/app/dev/builder`:
    - `classes-fields.tsx`: a block's classes (add, remove, create), a class's styles from "Styl dla", the page's classes (rename, delete with a confirmation);
    - `custom-css-field.tsx`: a block's CSS per device and the page's CSS, previewed after a pause in typing, saved when the field is left, problems listed;
    - `styles/live-styles.ts`: the live preview generalised to any change of the page (colours, classes, CSS);
    - every block renders its classes; the page's root is isolated (`builder.css`).
  - `css-tree` 3.2.1 added (MIT; `mdn-data` CC0-1.0 added to the licence allowlist with the developer's approval).
  - ADR 0026 (supersedes ADR 0020's containment); PLAN B4 checked.
- **Tests:**
  - `apps/web/lib`:
    - the sanitizer: declarations and rules, scoping (`&`, lists, functional pseudo-classes, media and support queries), selectors leaving the block or the page refused, keyframes, custom properties; a corpus of refused input (`@import`, `@font-face`, `@layer`, `@namespace`, `@charset`, `@property`, `@page`, `url()` in every form, `image-set`, `attr()`, `expression()`, escapes, `behavior`, `-moz-binding`, `</style>` in strings and selectors, media ranges with `<`, comments); lines of problems; limits;
    - classes: sanitising, block ids, class names in the HTML, new ids;
    - the stylesheet: the order of the page's CSS, classes, blocks and the blocks' CSS; a class's devices and states; stored text never reaching it; the declaration limit with custom CSS;
    - the rendered page: a block's classes, never anything else.
  - `apps/web/e2e/page-builder-custom-css.spec.ts` (3): a class created, given to two blocks, styled, renamed and deleted; a block's CSS per device with its problems listed and kept from the page, axe; the page's CSS with `body` as the page and weaker than the blocks' own styles, axe.
  - `apps/web/e2e/page-builder.spec.ts`: the public page loads no css-tree (the editor does).

  The sanitizer's, the classes' and the stylesheet's tests were written first and seen failing; the e2e specs were written after the panel's fields.
  - Manual: `docs/test-cases/1.10-builder.md` TC-1.10-16 to 19.

- **Review:** `/code-review` with typescript-reviewer and security-reviewer. Fixed:
  - **Security, high:** the page's CSS starting with a combinator (`~ x`, `+ x`) styled the page's siblings (the platform's header or banner); now only `>` or a descendant is allowed.
  - **Security, high:** a crafted page could carry 2000 blocks with 10,000 characters of CSS per device, all parsed before any limit (about 74 ms a block). Now at most 100,000 characters of the blocks' CSS are read per page, a text stops at 50 problems, and no CSS is read once the declaration budget is spent.
  - **Security, low:** `isolation: isolate` does not clip a fixed block; ADR 0026 now asks the platform's own interface to be positioned with a `z-index` of 1 or more on public pages.
  - The page's classes were read again on every change: they are read once per stored list. The CSS cache was first in, first out and filled by drafts: it is now least recently used, and drafts are checked without it.
  - A block holding a class the page no longer has showed an empty "Styl dla"; such ids are not offered.
  - Creating a class was two steps to undo; it is one, and the block's limit is checked first.
  - A draft of CSS left by switching the device or the block was lost: it is saved. Another copy of the panel could end the preview of the field being typed in; a value changed by undo now shows in the field.
  - The focus after removing a class from a block or deleting it from the page; a refused name stays with its error; names compared as they are kept (cut to 40 characters); the list of problems is not a live region (its count is announced when the field is left); the whole page kept when a class is deleted; the field keyed by the class it styles.
- **Deviations:**
  - A block's CSS is declarations alone or rules: css-tree 3.2 does not parse nested rules inside declarations, so declarations beside rules are reported.
  - The page's root (`body`, `html`, `:root`) is written `.oe-page`, not `:where(.oe-page)`: with no specificity it tied with the blocks' base look (found by the e2e spec).
  - Limits added after the security review: 50 problems per text, 100,000 characters of the blocks' CSS per page.
  - ADR numbered 0026: 0025 went to 2.2 (video and file storage).
- **Follow-ups:**
  - Phase 2 file storage: `url()` and `@font-face` for our own storage (ADR 0020, 0026).
  - Phase 4: classes and CSS stored by the pages module; classes shared across pages with the Theme SDK.

## 2026-12-31 — Panel extension points

- **Item:** outside the plan (approved by the developer). It extends the creator shell (1.5c) and the extension points (1.8).
- **Change:** PR (this branch, `feat/panel-extension-points`).
- **Built:**
  - `apps/web/lib/panel-extensions.tsx`, the one file a build based on this app replaces: `SidebarUsage` (a block under the panel's menu) and `settingsSections` (entries at the end of the settings menu). Both are empty here, so the panel does not change.
  - `apps/web/lib/settings-sections.ts`: the `SettingsSection` type, the app's own settings sections and `settingsMenu()`. The settings layout translates the entries, and `SettingsNav` only renders them.
  - `SidebarNav`: the frame of the usage slot is hidden when its content renders nothing.
  - `auth.sendToOwners({ organizationId, build })` in `packages/auth/src/owner-email.ts`, taken out of the deletion notice, which now uses it. The notice's emails do not change; the error in the log now says "owner email(s)".
  - No migrations and no new texts.
  - ADR 0052 (replaces one sentence of ADR 0018).
- **Tests:**
  - `packages/auth/test/account.test.ts`: both languages, the installation's default language, several roles, other staff and another platform left out, a platform that does not exist, a failed send, a recipient that `build` cannot change.
  - `apps/web/lib/settings-sections.test.ts`: the menu for both groups of roles in PL and EN, without and with added entries.
  - `packages/ui/test/shell.test.tsx`: a link in the block closes the phone's menu; an empty block hides its frame.
  - E2E `creator-shell.spec.ts` and `dashboard-account.spec.ts`: the app's own entries come first and in order; entries a build adds after them do not fail the tests.
  - Manual cases: `docs/test-cases/1.5c-creator-shell.md`, TC-1.5c-06 … 11 (the empty file and a trial filling).
- **Deviations:** none.
- **Follow-ups:**
  - An error that escapes the block replaces the whole panel; an error boundary can join with the first block that needs it.
