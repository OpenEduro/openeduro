# 0009 — Authentication with Better Auth

- **Status:** Accepted. The terms rule and the Google linking follow-up are superseded by [ADR 0013](0013-creator-sign-up-terms-and-google-linking.md); sign-up on an installation that has its platform by [ADR 0047](0047-sign-up-closes-with-the-platform.md).
- **Date:** 2026-12-02

## Context

Creators sign up with email and password (with email verification and password reset) or with Google. Every creator works inside an organization, and an organization is a tenant (ADR 0002). Self-hosted installs must work without paid services, and the setup must respect the database roles of ADR 0008.

## Decision

**Library.** Better Auth with the organization plugin (ADR 0003), wrapped by `@openeduro/auth`. Ids are UUIDs (`advanced.database.generateId: 'uuid'`), so an organization id is directly a `tenant_id`; `tenantIdOf(session)` returns the session's active organization.

**Storage.**

- Better Auth's tables live in the `auth` schema; its `pg` pool uses `search_path=auth`.
- A core migration creates the schema and gives the application role access to the tables the owner creates in it. `pnpm db:migrate` then creates and updates the tables with Better Auth's own migration engine (`getMigrations()`, the engine behind its CLI), run in code so that it shares one configuration with the runtime.
- At runtime Better Auth connects as `openeduro_app` (ADR 0008).
- Identities and memberships span tenants, so these tables have no tenant RLS. Modules never query the `auth` schema; they go through `@openeduro/auth`.
- **Accepted risk (developer's decision):** the application role can read everything in `auth`, including password hashes and session tokens, so SQL injection or a buggy module query would expose them. A separate database role for Better Auth was offered and declined for now; OAuth tokens are encrypted at rest (`account.encryptOAuthTokens`), and "modules never query `auth`" is a review rule.

**Account rules** (from the Register and NewPassword mockups), enforced in a Better Auth hook and exported for the UI:

- passwords: 10–128 characters with at least one letter and one digit, on sign-up, reset, change and set;
- name: 2–80 characters, on sign-up and profile update;
- email sign-up requires accepting the terms; `termsAcceptedAt` is stored on the user.

**Flows.**

- Email verification is required before the first sign-in. Opening the verification link does **not** sign anyone in: someone may register an address they do not own, and the real owner must not land in an account whose password the registrant knows.
- Password reset links are valid for 1 hour and work once, reset signs out every session, and the request answers the same for unknown addresses. The reset email is sent in the background, so the response time does not reveal whether the address has an account; a send that fails is logged with its error code only (SMTP errors quote addresses), and a send in flight is lost if the process stops at that moment.
- **Redirects:** every `callbackURL`, `redirectTo`, `newUserCallbackURL` and `errorCallbackURL` (body or query) must resolve to our origin, must not start with `//`, and may not contain whitespace, control characters or backslashes (browsers drop tabs and newlines and read `\` as `/`, which turns `/\t/evil.com` into `//evil.com`). Better Auth alone let a `callbackURL` given at sign-up reach the verification link, which would have turned our emails into an open redirect.
- Terms acceptance (`termsAcceptedAt`) is recorded only for email sign-up, where the terms are shown and enforced. Google sign-ups leave it empty until the app asks for acceptance (PLAN 1.2b / onboarding).
- Sign-up **tells when an account already exists** (`USER_ALREADY_EXISTS`), as the Register mockup does. Better Auth hides it by default when verification is required; this is a deliberate, approved trade-off for clarity, limited by the sign-up rate limit.
- "Continue with Google" is enabled when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.

**Rate limiting.** Better Auth's limiter, stored in the database so it works across instances. Sign-in allows 5 attempts per 15 minutes per client IP; other endpoints keep Better Auth's defaults (e.g. sign-up 3 per 10 seconds).

The client IP comes from `X-Forwarded-For`, so:

- in production the app runs behind a reverse proxy listed in `TRUSTED_PROXIES` (IP addresses or CIDR ranges; a `/0` range is refused), and Better Auth takes the first untrusted hop from the right. The proxy must append to or overwrite `X-Forwarded-For`, never pass the client's value through unchanged;
- **the app refuses to start in production without `TRUSTED_PROXIES`**: without it Better Auth trusts a single forged header (the limit can be bypassed) and puts every multi-hop request into one shared bucket (anyone can lock everyone out).

**Email.** An `EmailSender` adapter: SMTP (nodemailer) for self-hosted installs, API providers later. Mailpit catches all email in development and e2e. Texts are PL/EN messages in the package (next-intl format), rendered with `use-intl`; the full i18n wiring comes in PLAN item 1.4.

**Configuration.** `authConfigFromEnv()` refuses to start without `DATABASE_URL`, an http(s) `BETTER_AUTH_URL`, `SMTP_URL`, a valid `DEFAULT_LOCALE` and valid `TRUSTED_PROXIES` entries, or with a `BETTER_AUTH_SECRET` shorter than 32 characters. In production it also refuses an empty `TRUSTED_PROXIES`, a placeholder or low-entropy secret (the secret signs sessions and verification tokens, so a published one means account takeover), a non-https URL (except `localhost`, a secure context used by local production builds such as e2e) and a missing `EMAIL_FROM`. Telemetry is disabled explicitly. `pnpm db:seed` (demo tenant "Akademia Anny", published password) runs only for an app on localhost.

## Alternatives considered

- **Auth.js:** no built-in organizations, email/password or rate limiting; more code to write and secure.
- **Writing our own:** the riskiest option for the most security-sensitive part.
- **Better Auth CLI as a separate step:** a second configuration file to keep in sync with the runtime; the programmatic engine is the same.
- **A MikroORM adapter for Better Auth:** rejected in ADR 0003.
- **Locking the account after 5 failed attempts:** anyone could lock a victim out; per-IP limiting was chosen instead.
- **Hiding whether an account exists on sign-up** (Better Auth's default): rejected for clarity, see above.

## Consequences

- The application role can read every identity in the `auth` schema; keeping modules out of it is a review rule now and part of the RLS coverage check planned for PLAN item 1.3 (`auth` is allowlisted there).
- Production needs `TRUSTED_PROXIES`, SMTP credentials, `EMAIL_FROM` and a generated `BETTER_AUTH_SECRET`; the self-host package (Phase 7) must document them, including that the `search_path` startup parameter of the auth pool is not accepted by pgBouncer in transaction mode.
- The production checks run when `NODE_ENV=production`; staging environments must set it too.
- Residual risk: if someone registers a victim's address and the victim clicks the verification link, the account is verified with the registrant's password; if the victim later signs in with Google, Better Auth links Google to that account. Before 1.2b ships Google sign-in, remove the password when a social account is linked to an account that was never signed in with it.
- Follow-ups: a per-address limit for reset and verification emails (email bombing), removing unverified accounts after a few days (squatting), and security headers (`Referrer-Policy: no-referrer` and others) on the auth pages in 1.2b.
- The screens (PLAN item 1.2b) reuse the exported rules and messages.
