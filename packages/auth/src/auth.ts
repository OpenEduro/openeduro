import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { organization, twoFactor } from 'better-auth/plugins';
import { Pool } from 'pg';
import { sendDeletionNotice, type DeletionNotice } from './deletion-notice';
import type { EmailSender } from './email';
import { authEmail, type Locale } from './emails';
import {
  nameProblem,
  PANEL_LOCALES,
  passwordProblem,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  platformAddressProblem,
  platformNameProblem,
} from './rules';
import {
  requireSecondFactorAfterSocialSignIn,
  TWO_FACTOR_CHALLENGE_SECONDS,
} from './social-two-factor';

const SIGN_IN_WINDOW_SECONDS = 15 * 60;
const SIGN_IN_MAX_ATTEMPTS = 5;
const RESET_TOKEN_SECONDS = 60 * 60;
/** The issuer authenticator apps show next to the account (2FA, PLAN 1.7). */
const TOTP_ISSUER = 'OpenEduro';

/** A pool whose queries resolve unqualified table names in the `auth` schema (ADR 0009). */
export function authPool(connectionString: string): Pool {
  return new Pool({ connectionString, options: '-c search_path=auth' });
}

/** Everything that shapes the database schema. Shared by the runtime and by `migrateAuth()`. */
export function schemaOptions(database: Pool) {
  return {
    database,
    plugins: [organization(), twoFactor({ issuer: TOTP_ISSUER })],
    user: {
      additionalFields: {
        // The panel's language (mockup Account); it wins over the browser's (PLAN 1.7).
        locale: { type: 'string', required: false, input: true },
        // Kept so existing and new databases have the same columns. The open-source sign-up shows no terms and
        // leaves it empty; an edition that shows terms at sign-up records the acceptance here (ADR 0013).
        termsAcceptedAt: { type: 'date', required: false, input: false },
      },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      customRules: {
        '/sign-in/email': { window: SIGN_IN_WINDOW_SECONDS, max: SIGN_IN_MAX_ATTEMPTS },
      },
    },
    advanced: { database: { generateId: 'uuid' } },
    telemetry: { enabled: false },
  } satisfies BetterAuthOptions;
}

export interface AuthConfig {
  /** Runtime connection as the application role (DATABASE_URL, ADR 0008). */
  databaseUrl: string;
  /** Public URL of the app, used in emailed links (BETTER_AUTH_URL). */
  baseURL: string;
  /** At least 32 random characters (BETTER_AUTH_SECRET). */
  secret: string;
  email: EmailSender;
  locale?: Locale;
  /** Reverse proxies whose X-Forwarded-For entries are trusted for rate limiting (TRUSTED_PROXIES). */
  trustedProxies?: string[];
  google?: { clientId: string; clientSecret: string };
  /** Who may create an organization (platform); the open-source default allows one per installation. */
  organizationPolicy?: OrganizationPolicy;
}

/**
 * Decides whether a user may create an organization. An extension point (ADR 0004, 0014): a hosted edition with
 * many creators per installation passes its own.
 */
export type OrganizationPolicy = (input: {
  userId: string;
  /** Organizations that already exist in the installation. */
  organizations: number;
}) => boolean | Promise<boolean>;

/** Open source: one platform per installation; several are a commercial feature (ADR 0002, 0004). */
export const onePlatformPerInstallation: OrganizationPolicy = ({ organizations }) =>
  organizations === 0;

async function countOrganizations(pool: Pool): Promise<number> {
  const result = await pool.query<{ count: number }>(
    'select count(*)::int as count from organization',
  );
  return result.rows[0]?.count ?? 0;
}

function reject(code: string | null): void {
  if (code) throw new APIError('BAD_REQUEST', { code, message: code });
}

/**
 * The Register mockup tells that an account already exists. Better Auth hides it when email verification is
 * required, so this is a deliberate, approved trade-off (ADR 0009); sign-up is rate limited per IP.
 */
async function rejectExistingAccount(
  ctx: { context: { internalAdapter: { findUserByEmail(email: string): Promise<unknown> } } },
  email: string,
): Promise<void> {
  if (await ctx.context.internalAdapter.findUserByEmail(email.trim().toLowerCase())) {
    throw new APIError('UNPROCESSABLE_ENTITY', {
      code: 'USER_ALREADY_EXISTS',
      message: 'USER_ALREADY_EXISTS',
    });
  }
}

const SIGN_UP_EMAIL = '/sign-up/email';
const NEW_PASSWORD_PATHS = new Set(['/reset-password', '/change-password', '/set-password']);

const REDIRECT_FIELDS = ['callbackURL', 'redirectTo', 'newUserCallbackURL', 'errorCallbackURL'];

/** Only paths on our own site or absolute URLs on our own origin; never `//host`, `/\\host` or other schemes. */
// Browsers drop tabs and newlines and read "\\" as "/" when parsing a URL, which turns "/\t/evil.com" or
// "/\\evil.com" into "//evil.com". Such characters never belong in our redirect targets, so they are refused.
const SPACE = 0x20;
const DELETE = 0x7f;

function hasUnsafeRedirectCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= SPACE || code === DELETE || character === '\\') return true;
  }
  return false;
}

export function isSafeRedirect(value: string, base: URL): boolean {
  if (value === '' || hasUnsafeRedirectCharacter(value) || value.startsWith('//')) return false;
  try {
    return new URL(value, base).origin === base.origin;
  } catch {
    return false;
  }
}

/**
 * Better Auth does not check every redirect target (e.g. a `callbackURL` given at sign-up ends up in the
 * verification link). Emails from our domain must never send people to another site (ADR 0009).
 */
function rejectUnsafeRedirects(sources: Record<string, unknown>[], base: URL): void {
  for (const source of sources) {
    for (const field of REDIRECT_FIELDS) {
      const value = source[field];
      const absent = value === undefined || value === null;
      if (!absent && !(typeof value === 'string' && isSafeRedirect(value, base))) {
        throw new APIError('FORBIDDEN', { code: 'INVALID_REDIRECT', message: 'INVALID_REDIRECT' });
      }
    }
  }
}

/** The logo comes with file storage and nothing reads metadata yet: refuse values no one checks (ADR 0014). */
function rejectUnsupportedPlatformFields(fields: Record<string, unknown>): void {
  if (fields.logo !== undefined || fields.metadata !== undefined) {
    reject('PLATFORM_FIELD_NOT_SUPPORTED');
  }
}

/** Enforces the redirect rule on every endpoint and the account rules of the mockups where names or passwords are set. */
const accountRules = (base: URL) =>
  createAuthMiddleware(async (ctx) => {
    // Values are narrowed with String() / === true / typeof below, so untyped records are safe here.
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    rejectUnsafeRedirects([body, (ctx.query ?? {}) as Record<string, unknown>], base);
    // A Google id token signs in without the redirect, so the second step could not be asked for; the app never
    // uses it (ADR 0016).
    if (ctx.path === '/sign-in/social' && 'idToken' in body) {
      reject('ID_TOKEN_SIGN_IN_DISABLED');
    }
    if (ctx.path === SIGN_UP_EMAIL) {
      reject(nameProblem(String(body.name ?? '')));
      reject(passwordProblem(String(body.password ?? '')));
      await rejectExistingAccount(ctx, String(body.email ?? ''));
    }
    if (NEW_PASSWORD_PATHS.has(ctx.path)) {
      reject(passwordProblem(String(body.newPassword ?? '')));
    }
    if (ctx.path === '/update-user' && body.name !== undefined) {
      reject(nameProblem(String(body.name)));
    }
    // Every path that writes user fields accepts `locale` (an additional field with `input: true`).
    if (body.locale !== undefined && !PANEL_LOCALES.some((locale) => locale === body.locale)) {
      reject('LOCALE_NOT_SUPPORTED');
    }
    if (ctx.path === '/organization/create') {
      reject(platformNameProblem(String(body.name ?? '')));
      reject(platformAddressProblem(String(body.slug ?? '')));
      rejectUnsupportedPlatformFields(body);
    }
    if (ctx.path === '/organization/update') {
      const data = (body.data ?? {}) as Record<string, unknown>;
      if (data.name !== undefined) reject(platformNameProblem(String(data.name)));
      if (data.slug !== undefined) reject(platformAddressProblem(String(data.slug)));
      rejectUnsupportedPlatformFields(data);
    }
  });

/** Sends without making the caller wait, so response times do not reveal whether an address has an account. */
function sendInBackground(email: EmailSender, message: Parameters<EmailSender['send']>[0]): void {
  email.send(message).catch((error: unknown) => {
    // Only the error code: SMTP messages often quote the recipient address, which is personal data.
    const code = (error as { code?: unknown } | null)?.code;
    console.error(`Sending an auth email failed (${typeof code === 'string' ? code : 'no code'})`);
  });
}

export function createAuth(config: AuthConfig) {
  const pool = authPool(config.databaseUrl);
  const policy = config.organizationPolicy ?? onePlatformPerInstallation;
  const mayCreate = async (userId: string) =>
    policy({ userId, organizations: await countOrganizations(pool) });
  try {
    const auth = buildAuth(config, pool, mayCreate);
    const mayOnOrganization =
      (action: 'update' | 'delete') =>
      async (headers: Headers): Promise<boolean> => {
        try {
          const result = await auth.api.hasPermission({
            headers,
            body: { permissions: { organization: [action] } },
          });
          return result.success;
        } catch {
          // Not signed in, no active organization, or no longer a member.
          return false;
        }
      };
    return Object.assign(auth, {
      close: () => pool.end(),
      /** The organization policy for this user, e.g. to explain on screen why they cannot create one. */
      canCreateOrganization: mayCreate,
      /**
       * Whether the signed-in user may change their active organization's settings: a current member with the
       * `organization:update` permission (owner or admin).
       */
      canManageOrganization: mayOnOrganization('update'),
      /**
       * Whether the signed-in user may export and schedule the deletion of their active organization: the owner
       * (`organization:delete`). The deletion itself runs in the worker, never over Better Auth's API (ADR 0015).
       */
      canDeleteOrganization: mayOnOrganization('delete'),
      /**
       * Emails the organization's owners that its deletion was scheduled or cancelled (ADR 0017). Called by the
       * worker's `platform-deletion` jobs; throws when a send fails, so the job is retried.
       */
      sendDeletionNotice: (organizationId: string, notice: DeletionNotice) =>
        sendDeletionNotice(
          {
            context: auth.$context,
            email: config.email,
            baseURL: config.baseURL,
            locale: config.locale ?? 'pl',
          },
          organizationId,
          notice,
        ),
    });
  } catch (error) {
    void pool.end();
    throw error;
  }
}

function buildAuth(
  config: AuthConfig,
  pool: Pool,
  mayCreateOrganization: (userId: string) => Promise<boolean>,
) {
  const locale = config.locale ?? 'pl';
  const schema = schemaOptions(pool);

  return betterAuth({
    ...schema,
    // Same plugin as the schema options (the policy does not change tables), plus who may create an organization.
    // Server calls without a session (the seed) are system actions and skip it.
    plugins: [
      organization({
        allowUserToCreateOrganization: (user) => mayCreateOrganization(user.id),
        // Deleting a platform over the API would skip its tenant data; the DataPrivacy screen schedules the whole
        // deletion instead (ADR 0015).
        disableOrganizationDeletion: true,
      }),
      // Codes from an authenticator app; turned on only after the first correct code (PLAN 1.7). Asked for after a
      // Google sign-in too (hooks below, ADR 0016).
      twoFactor({ issuer: TOTP_ISSUER, twoFactorCookieMaxAge: TWO_FACTOR_CHALLENGE_SECONDS }),
    ],
    user: {
      ...schema.user,
      // A new address gets a link; the change applies once it is opened, and the old address is told (hooks below).
      changeEmail: { enabled: true },
    },
    appName: 'OpenEduro',
    baseURL: config.baseURL,
    secret: config.secret,
    trustedOrigins: [config.baseURL],
    advanced: {
      ...schema.advanced,
      ...(config.trustedProxies?.length
        ? { ipAddress: { trustedProxies: config.trustedProxies } }
        : {}),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      resetPasswordTokenExpiresIn: RESET_TOKEN_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        sendInBackground(
          config.email,
          authEmail('resetPassword', { locale, to: user.email, name: user.name, url }),
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      // A new link only for someone who knows the password, so nobody can flood another person's inbox (ADR 0013).
      sendOnSignIn: true,
      // Off on purpose: someone may register an address they do not own; the owner who clicks the link must not
      // end up signed in to an account whose password the registrant knows (ADR 0009).
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }, request) =>
        config.email.send(
          authEmail(request?.url.includes('/change-email') ? 'confirmNewEmail' : 'verifyEmail', {
            locale,
            to: user.email,
            name: user.name,
            url,
          }),
        ),
    },
    ...(config.google ? { socialProviders: { google: config.google } } : {}),
    account: {
      encryptOAuthTokens: true,
      // Google never joins an existing account with the same address on its own: whoever registered that address
      // may know its password. Linking happens on purpose from the account screen (ADR 0013).
      accountLinking: { disableImplicitLinking: true },
    },
    hooks: {
      before: accountRules(new URL(config.baseURL)),
      after: createAuthMiddleware(async (ctx) => {
        await requireSecondFactorAfterSocialSignIn(ctx);
        // Someone with the session asked to move the account to another address: tell the current one, so a
        // takeover does not go unnoticed (PLAN 1.7). Better Auth answers the same when the new address is taken.
        if (ctx.path !== '/change-email' || ctx.context.returned instanceof APIError) return;
        const session = await getSessionFromCtx(ctx);
        const newEmail = (ctx.body as { newEmail?: unknown } | undefined)?.newEmail;
        if (!session || typeof newEmail !== 'string') return;
        sendInBackground(
          config.email,
          authEmail('emailChangeRequested', {
            locale,
            to: session.user.email,
            name: session.user.name,
            newEmail,
          }),
        );
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // A new session starts in the user's organization (= tenant), so tenant data is available right away.
          before: async (session, context) => {
            if (session.activeOrganizationId || !context) return undefined;
            // The oldest membership, so the starting tenant is the same on every sign-in.
            const [membership] = await context.context.adapter.findMany<{ organizationId: string }>(
              {
                model: 'member',
                where: [{ field: 'userId', value: session.userId }],
                sortBy: { field: 'createdAt', direction: 'asc' },
                limit: 1,
              },
            );
            return membership
              ? { data: { ...session, activeOrganizationId: membership.organizationId } }
              : undefined;
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
/** Better Auth as configured here, without the helpers `createAuth` adds. */
export type AuthInstance = ReturnType<typeof buildAuth>;
