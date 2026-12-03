# 0013 — Creator sign-up: terms, Google account linking and verification links

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

PLAN item 1.2b builds the Login, Register, ForgotPassword and NewPassword screens. Three things from ADR 0009 need a decision before they ship:

- **Terms.** ADR 0009 requires accepting the terms on email sign-up and stores `termsAcceptedAt`. In the open-source app the person who uses the creator Register screen is the one who runs the installation (one organization per installation; several organizations are a commercial feature), so there are no terms for them to accept. At that point no organization exists either, so there are no settings that could hold the links. The terms a creator's students accept (Checkout, LeadMagnet, student sign-up) are a different matter: the creator sets those links in the panel's settings.
- **Google.** ADR 0009 accepted a residual risk. Someone registers a victim's address with their own password, the victim opens the verification link, and later signs in with Google. Better Auth then joins Google to that account, and the registrant still knows its password. ADR 0009 asked for a fix before Google sign-in ships.
- **Unverified sign-in.** Someone who signs in before confirming the address needs a way to get a new verification link.

## Decision

- **No terms on creator sign-up in the open-source app.**
  - The sign-up hook no longer requires `acceptTerms`, and `termsAcceptedAt` is no longer written: recording the acceptance of terms that were never shown would be false.
  - The column stays, so the schema does not change; an edition that shows terms at sign-up fills it.
  - This supersedes the terms rule of ADR 0009.
- **No implicit account linking.**
  - `account.accountLinking.disableImplicitLinking: true`: signing in with Google never joins an existing account with the same address on its own.
  - The login page then says that an account with this address exists and asks the user to sign in with the password. The real owner of the address can reset the password, which ends every other session.
  - Linking Google on purpose arrives with the account screen (PLAN 1.7).
  - This replaces the "remove the password when Google is linked" follow-up of ADR 0009.
- **A new verification link on sign-in.**
  - `emailVerification.sendOnSignIn: true`: signing in with the right password to an unverified account emails a new link.
  - There is no "send the link again" button that needs only an address, so nobody can flood another person's inbox. The sign-in limit (5 attempts per 15 minutes per IP) applies.
- **The screens call the HTTP API.**
  - The forms post to `/api/auth/*` from the browser instead of calling `auth.api` in server actions: Better Auth's rate limits and origin checks only apply to HTTP requests.
  - Pages that need the session read it on the server, as the panel does (ADR 0012).

## Alternatives considered

- **A terms checkbox with links from environment variables:** rejected by the developer. The links belong in the panel's settings, and the open-source sign-up has nobody who would accept them.
- **Terms links stored as installation settings now:** there is no screen to edit them yet, and nothing in the open-source app would show them.
- **Removing the password when Google is linked** (ADR 0009's follow-up): more code in a sensitive path, and the account stays shared until someone signs in with Google.
- **A "send the link again" button:** it needs only an address, so it can be used to flood inboxes.
- **Server actions calling `auth.api`:** they bypass rate limiting.

## Consequences

- Accounts created before this change keep their `termsAcceptedAt` values.
- Someone who registered with a password cannot use "Continue with Google" until linking exists (PLAN 1.7); the login page tells them why.
- A hosted edition that needs terms at sign-up adds them through an extension point when it needs them; none exists yet.
- The phase 1 follow-up "ask Google users to accept the terms" is dropped.
- The creator's own terms, privacy policy and marketing consent for students are planned with the student screens (PLAN Phase 3).
