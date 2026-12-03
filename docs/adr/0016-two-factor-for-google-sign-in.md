# 0016 — Two-step verification for Google sign-in

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

PLAN item 1.7 added two-step verification (TOTP and backup codes) with Better Auth's `twoFactor` plugin. The plugin asks for the code only after a credential sign-in (`/sign-in/email`, `/sign-in/username`, `/sign-in/phone-number`). Signing in with Google (`/callback/:id`) gave a full session without it, and the account screen had to say so. The developer wants the code after a Google sign-in too (PLAN 1.7b).

Better Auth has no option for this. Two other endpoints matter:

- **`/sign-in/social` with an `idToken`** signs in directly, without the redirect.
- **`/link-social`** links Google to the signed-in account from the account screen, so it creates no new session.

## Decision

- **The Google callback starts the same second step as a password.** An `after` hook on `/callback/:id` acts only when the callback created a session for a user with 2FA on (`requireSecondFactorAfterSocialSignIn`, `@openeduro/auth`). It:
  - removes that session and its cookie;
  - creates the plugin's pending sign-in state: a verification row `2fa-…` naming the user, an attempt counter `2fa-attempts-…` and the signed `two_factor` cookie, all for 10 minutes. `twoFactorCookieMaxAge` is set to the same value;
  - redirects to `/login/two-factor?callbackURL=…`. The callback's own target is kept when it is on our origin; otherwise `/admin` is used.
- **The 2FA screen finishes it unchanged.** `/two-factor/verify-totp` and `/two-factor/verify-backup-code` create the session. The limit of 5 attempts per challenge applies, as after a password.
- **Sign-in with an `idToken` is refused** (`ID_TOKEN_SIGN_IN_DISABLED`, in the `before` hook). It skips the redirect, so it could not ask for the code, and the app never uses it.
- **Linking is left alone.** `/link-social` creates no session, so the hook does nothing.
- **The account screen drops its note** that Google sign-in skips the code.

## Alternatives considered

- **A "pending second factor" flag on a full session**, checked by the panel: the session would already work for every Better Auth endpoint, such as changing the email or the password, so the check would have to be repeated everywhere.
- **Turning off Google sign-in for accounts with 2FA:** it takes away a sign-in method people chose, and a Google account can have its own 2-step verification.
- **Waiting for Better Auth to support it:** the developer wants it now.

## Consequences

- The hook copies three internals of the plugin, which Better Auth does not export: the cookie name `two_factor` and the `2fa-` and `2fa-attempts-` identifiers. `packages/auth/test/google-two-factor.test.ts` runs the real OAuth callback (only Google's token endpoint is replaced) and the real verify endpoints, so a Better Auth upgrade that changes them fails there.
- A Playwright test cannot pass Google's own sign-in page. The browser part is a manual test case with a real Google account.
- Any other social provider added later goes through the same callback and gets the same second step.
- The hook covers the paths that exist today. A plugin that creates sessions another way (one-tap, magic link, generic OAuth, email OTP) must get the same check before it is installed. None is installed.
- If the pending state cannot be stored, the sign-in fails, because the session is already removed. It never continues without the second step.
