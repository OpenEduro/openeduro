import { APIError, isAPIError } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { generateRandomString } from 'better-auth/crypto';

type SessionCookieContext = Parameters<typeof deleteSessionCookie>[0];

/** The 2FA sign-in screen of the web app; it reads `callbackURL` like the password sign-in's. */
export const TWO_FACTOR_SIGN_IN_PATH = '/login/two-factor';

/** How long a pending second step lasts, for every sign-in method (Better Auth's `twoFactorCookieMaxAge`). */
export const TWO_FACTOR_CHALLENGE_SECONDS = 10 * 60;

/**
 * Better Auth's two-factor plugin keeps a pending sign-in in a signed `two_factor` cookie that names a verification
 * row (`2fa-…` → user id) and an attempt counter (`2fa-attempts-…`). It is created only after a password sign-in,
 * so the social callback starts the same state itself (ADR 0016). Not exported by Better Auth: the Google 2FA
 * integration test runs the real verify endpoints, so an upgrade that changes it fails there.
 */
const TWO_FACTOR_COOKIE = 'two_factor';
const SOCIAL_CALLBACK_PATH = '/callback/:id';

function redirectTarget(returned: unknown, baseURL: string): string {
  const fallback = '/admin';
  if (!isAPIError(returned)) return fallback;
  const location = new Headers(returned.headers).get('location');
  if (!location) return fallback;
  const base = new URL(baseURL);
  const target = new URL(location, base);
  return target.origin === base.origin
    ? `${target.pathname}${target.search}${target.hash}`
    : fallback;
}

/**
 * After a Google sign-in (`/callback/:id`) of someone with 2FA on: no session yet. The one the callback created is
 * removed, the pending second step is started and the browser goes to the 2FA screen, which finishes the sign-in
 * with `/two-factor/verify-totp` or a backup code exactly like after a password. Linking from the account screen
 * creates no session and is left alone.
 */
export async function requireSecondFactorAfterSocialSignIn(
  ctx: SessionCookieContext & { path?: string; context: { returned?: unknown } },
): Promise<void> {
  const signedIn = ctx.context.newSession;
  if (ctx.path !== SOCIAL_CALLBACK_PATH || !signedIn?.user.twoFactorEnabled) return;
  const target = redirectTarget(ctx.context.returned, ctx.context.baseURL);
  const { internalAdapter } = ctx.context;

  deleteSessionCookie(ctx, true);
  await internalAdapter.deleteSession(signedIn.session.token);
  ctx.context.setNewSession(null);

  const identifier = `2fa-${generateRandomString(20)}`;
  const expiresAt = new Date(Date.now() + TWO_FACTOR_CHALLENGE_SECONDS * 1000);
  const pending = await internalAdapter.createVerificationValue({
    value: signedIn.user.id,
    identifier,
    expiresAt,
  });
  const attempts = await internalAdapter.createVerificationValue({
    value: '0',
    identifier: `2fa-attempts-${identifier}`,
    expiresAt,
  });
  if (!pending || !attempts) {
    // The session is already gone: the sign-in fails instead of continuing without the second step.
    await internalAdapter.deleteVerificationByIdentifier(identifier);
    throw new APIError('INTERNAL_SERVER_ERROR', {
      code: 'FAILED_TO_CREATE_VERIFICATION',
      message: 'FAILED_TO_CREATE_VERIFICATION',
    });
  }
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE, {
    maxAge: TWO_FACTOR_CHALLENGE_SECONDS,
  });
  await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
  throw ctx.redirect(`${TWO_FACTOR_SIGN_IN_PATH}?callbackURL=${encodeURIComponent(target)}`);
}
