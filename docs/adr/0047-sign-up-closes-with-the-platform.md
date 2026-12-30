# 0047 — Sign-up closes once the installation has its platform

- **Status:** Accepted (developer's decision, 2026-12-30). Changes one point of [ADR 0009](0009-authentication-with-better-auth.md): sign-up telling that an account already exists.
- **Date:** 2026-12-31

## Context

The Register screen makes a creator's account. An open-source installation has one platform (ADR 0002, 0014), so after its creator has set it up, nobody else has a use for that screen: a second creator only reaches "Ta instalacja ma już platformę". Buyers and students never sign up there; a purchase, a free product or the creator makes their accounts (ADR 0028).

ADR 0009 accepted that sign-up tells whether an address has an account. That was a trade-off for a creator who forgot about an earlier account. On an installation with customers the same answer is about the platform's buyers.

## Decision

- **When it closes.** Sign-up is open while the installation has no platform and closed once it has one. The first account does not close it, so a typo in the address or a lost email does not lock the creator out. After the platform is deleted (ADR 0015) it opens again by itself.
- **The answer.** Closed sign-up refuses with 403 `SIGN_UP_CLOSED` before it looks at the input, so the answer is the same whether or not the address has an account. While sign-up is open, it still tells that an account exists (ADR 0009).
- **Google.** "Continue with Google" signs in accounts that have Google linked and makes no new ones while sign-up is closed; the login screen explains it.
- **Screens.** `/register` says that sign-up is closed and links to the login; the login screen drops "Załóż konto".
- **What stays.** Signing in, password reset, and the accounts the server makes (students, seeds). The rule is checked on requests to the sign-up endpoint and on the way back from Google, not where accounts are saved.
- **Extension point.** `signUpPolicy` in `createAuth`, next to `organizationPolicy`, with `signUpUntilPlatformExists` as the default. A hosted edition, where every creator signs up, must pass its own.

## Alternatives considered

- **Closing after the first account.** Rejected: a mistyped address would lock the creator out of their own installation.
- **An environment variable.** Rejected: one more setting to know about, and the safe value would not be the default.
- **Answering "check your email" for every address.** Rejected: it hides accounts too, but leaves a form that makes accounts nobody can use.

## Consequences

- An edition that sets `organizationPolicy` to allow several platforms must set `signUpPolicy` too, or its sign-up closes after the first platform.
- Team invitations do not exist yet. When they arrive, a person with a valid invitation must be able to create an account while sign-up is closed.
- An account made before the platform existed stays and can sign in; it reaches the "already has a platform" screen.
