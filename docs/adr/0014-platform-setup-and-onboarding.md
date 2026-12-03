# 0014 — Platform setup and onboarding

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

PLAN item 1.6 turns a new creator account into a platform (a tenant) through the onboarding wizard of mockups `Onboarding1`–`Onboarding8`. Several things need a decision:

- **Where the platform lives.** An organization is a tenant (ADR 0002, 0009), but the wizard also collects settings: what the creator does, language, currency and time zone.
- **Who may create a platform.** ADR 0002 and 0004 make several organizations in one self-hosted installation a commercial feature, while a hosted edition serves many creators from one installation.
- **Steps without a home yet.** Three of the eight steps depend on modules that do not exist yet: payments (Stripe Connect), the first course or a student import, and the logo upload (file storage).
- **Subdomains.** The platform's address is a subdomain, but nothing is served on it yet.

## Decision

- **The platform is a Better Auth organization.** Its name and address (`slug`) are kept in the `auth` schema, and `@openeduro/auth` creates and updates it.
  - Rules from the mockups apply on every path, including the HTTP API: names of 2–60 characters, and addresses of 3–32 lower-case letters, digits and inner hyphens.
  - Addresses the product uses (`admin`, `api`, `app`, `www`…) are reserved.
- **Who may create one is an extension point.** `AuthConfig.organizationPolicy` decides, through Better Auth's `allowUserToCreateOrganization`, so the HTTP endpoint obeys it as well.
  - The open-source default, `onePlatformPerInstallation`, allows one organization per installation. Registration stays open (team invitations will need it); a later user sees "this installation already has a platform".
  - A hosted edition passes its own policy. Server calls without a session, such as the demo seed, are not limited.
- **Settings live in the `organization` module.** `modules/organization` holds a tenant-scoped `organization_profile` table with RLS.
  - It stores the "about you" answers, the default language, the currency and the time zone.
  - The module never reads the `auth` schema.
- **The wizard is outside the panel's shell.**
  - It lives at `/admin/onboarding`; the shell moved into the `app/admin/(panel)` route group.
  - Panel layouts and pages call `requirePlatform()`, which extends ADR 0012's `requireSession()`. Without a platform, or until its required settings are saved, it redirects to the wizard.
  - Each step saves when the creator moves on, so the wizard resumes at the first unsaved required step.
  - "About you" is kept in the browser until the platform step, because before that there is no tenant to store it in.
- **Steps arrive with their modules.** The wizard of 1.6 has the steps whose data has a home: about you, platform, brand, language and currency, invoice data, done.
  - Payments and the first course or import are added by the payments and courses modules, together with their items in the dashboard's setup list.
  - The logo arrives with file storage.
- **Subdomain resolution waits for its first consumer.** Onboarding only reserves a unique address. Resolving tenants by subdomain comes with the first pages served on it (the student area, PLAN Phase 2).
- **The domain shown after the address** is `PLATFORM_DOMAIN`, or the host of `BETTER_AUTH_URL` when it is not set. The hosted edition's domain is not written into the code.

## Alternatives considered

- **Settings in the organization's `metadata` JSON (Better Auth):** modules would have to read the `auth` schema, which ADR 0009 rules out, and there would be no RLS.
- **Several platforms per installation in the open-source app:** contradicts ADR 0002 and 0004.
- **Checking the one-platform rule only in the wizard:** the organization endpoint is public, so the rule would be easy to bypass.
- **Placeholder steps for payments and the first course:** screens that do nothing would mislead creators.
- **A file-storage adapter and MinIO now, for the logo:** a large piece of work that the first uploads (Phase 2) need anyway.
- **Resolving subdomains now:** nothing would use it until Phase 2.

## Consequences

- Every panel page now needs a set-up platform, and the demo seed saves Akademia Anny's settings.
- E2E of onboarding needs an installation without a platform. `scripts/ci/local.sh` creates a second, empty database (`openeduro_e2e_fresh`) on every run, and Playwright starts a second server for `e2e/fresh-install/`.
- Two people creating the very first platform at the same moment could both pass the count check. This is accepted for a self-hosted installation; the policy can be made strict later if needed.
- A member who joins an existing platform will need an active organization on their session. Invitations (PLAN Phase 7) must take care of it.
