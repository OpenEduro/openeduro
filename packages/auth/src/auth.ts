import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { magicLink, organization, twoFactor } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from 'better-auth/plugins/organization/access';
import { Pool } from 'pg';
import { z } from 'zod';
import { sendDeletionNotice, type DeletionNotice } from './deletion-notice';
import type { EmailMessage, EmailSender } from './email';
import {
  FALLBACK_BRAND_COLOR,
  emailChangeEmail,
  studentAccessEmail,
  studentLinkEmail,
  type StudentBrand,
  type StudentBrandParts,
} from '@openeduro/email';
import {
  createDeletionToken,
  discardDeletionToken,
  isDeletionToken,
  removeStudent,
} from './student-deletion';
import { authEmail, type Locale } from './emails';
import { sendToOwners, type OwnerEmailOptions } from './owner-email';
import {
  NAME_MAX_LENGTH,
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
import {
  MAGIC_LINK_SECONDS,
  isMemberOf,
  mayUseMagicLink,
  memberRole,
  platformById,
  platformOfHost,
  rolesOf,
  STUDENT_ROLE,
  studentAreaOrigin,
  studentOf,
  studentPage,
  studentsOf,
  takeMagicLinkSend,
  welcomeInProgress,
  type PlatformRef,
  type StudentHosts,
  type StudentPageFilter,
} from './students';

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
  /** Whether strangers may create an account; by default only until the installation has a platform (ADR 0047). */
  signUpPolicy?: SignUpPolicy;
  /**
   * PLATFORM_DOMAIN: student areas are served at `<address>.<platformDomain>` (ADR 0028). Without it, the app's own
   * address serves the installation's only platform.
   */
  platformDomain?: string;
  /**
   * A platform's brand colour and seller data for its students' emails (ADR 0036), given by the app so that auth does
   * not read the organization module; null or a failed lookup sends them with the default accent.
   */
  studentBrand?: (organizationId: string) => Promise<StudentBrandParts | null>;
}

/** Roles of a platform's members: the panel's owner, admin and member, plus students, who have no permission. */
const accessControl = createAccessControl(defaultStatements);
const ROLES = {
  owner: ownerAc,
  admin: adminAc,
  member: memberAc,
  [STUDENT_ROLE]: accessControl.newRole({}),
};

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

/**
 * Decides whether people may create an account themselves, with a password or with Google. An extension point (ADR
 * 0047): a hosted edition, where every creator signs up, passes its own. Accounts the server makes (a student's after
 * a purchase or an import, seeds) do not ask it.
 */
export type SignUpPolicy = (input: {
  /** Organizations that already exist in the installation. */
  organizations: number;
}) => boolean | Promise<boolean>;

/** Open source: sign-up is for whoever sets the installation up, so it closes once there is a platform. */
export const signUpUntilPlatformExists: SignUpPolicy = ({ organizations }) => organizations === 0;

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
/** Where a person comes back from Google, `/callback/:id`. */
const OAUTH_CALLBACK = '/callback/';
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

/**
 * The organization's endpoints list members with their emails and change the platform: a student never uses them,
 * on any platform where they are a student (ADR 0028).
 */
async function rejectStudentsOnOrganizationEndpoints(
  ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0],
  pool: Pool,
  body: Record<string, unknown>,
): Promise<void> {
  if (!ctx.path.startsWith('/organization/') || ctx.path === '/organization/list') return;
  const session = await getSessionFromCtx(ctx);
  if (!session) return;
  const roles = await rolesOf(pool, session.user.id);
  const studying = roles.filter((each) => each.role === STUDENT_ROLE);
  if (studying.length === 0) return;
  const forbidden = () => new APIError('FORBIDDEN', { code: 'STUDENT', message: 'STUDENT' });
  // Someone who only learns never uses these endpoints.
  if (studying.length === roles.length) throw forbidden();
  // Someone who also runs a platform: every way an endpoint can name a platform is checked, as Better Auth prefers
  // an address (slug) over an id.
  const query = (ctx.query ?? {}) as Record<string, unknown>;
  const named = [
    body.organizationId,
    query.organizationId,
    body.organizationSlug,
    query.organizationSlug,
    session.session.activeOrganizationId,
  ].filter((value): value is string => typeof value === 'string' && value !== '');
  if (studying.some((each) => named.includes(each.organizationId) || named.includes(each.slug))) {
    throw forbidden();
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A change must come from the address it is sent to. Better Auth trusts every allowed host as an origin, and
 * platforms' addresses are the same site, so a page on one platform could otherwise send a signed-in student's
 * changes to another platform (ADR 0028).
 */
function rejectOtherOrigins(request: Request | undefined, base: URL): void {
  if (!request || SAFE_METHODS.has(request.method)) return;
  const origin = request.headers.get('origin');
  if (!origin) return;
  let host: string | null;
  try {
    host = new URL(origin).host;
  } catch {
    host = null;
  }
  if (host !== base.host) {
    throw new APIError('FORBIDDEN', { code: 'CROSS_ORIGIN', message: 'CROSS_ORIGIN' });
  }
}

/**
 * Requests coming back from Google that may create an account. Decided before Better Auth opens the transaction that
 * saves it: the rule reads the database, and a second connection taken while a transaction holds one can leave every
 * request waiting for the pool.
 */
const mayCreateFromOAuth = new WeakSet<Request>();

/** Enforces the redirect rule on every endpoint and the account rules of the mockups where names or passwords are set. */
const accountRules = (fallbackBase: URL, pool: Pool, canSignUp: () => Promise<boolean>) =>
  createAuthMiddleware(async (ctx) => {
    // Values are narrowed with String() / === true / typeof below, so untyped records are safe here.
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    // Redirects stay on the address the request came to: the app's, or a platform's own (ADR 0028).
    const base = ctx.context.baseURL ? new URL(ctx.context.baseURL) : fallbackBase;
    rejectUnsafeRedirects([body, (ctx.query ?? {}) as Record<string, unknown>], base);
    rejectOtherOrigins(ctx.request, base);
    await rejectStudentsOnOrganizationEndpoints(ctx, pool, body);
    // A Google id token signs in without the redirect, so the second step could not be asked for; the app never
    // uses it (ADR 0016).
    if (ctx.path === '/sign-in/social' && 'idToken' in body) {
      reject('ID_TOKEN_SIGN_IN_DISABLED');
    }
    if (ctx.path?.startsWith(OAUTH_CALLBACK) && ctx.request && (await canSignUp())) {
      mayCreateFromOAuth.add(ctx.request);
    }
    if (ctx.path === SIGN_UP_EMAIL) {
      // Before anything about the input, so the answer never tells whether an address has an account (ADR 0047).
      // A call without a request comes from the server itself (seeds).
      if (ctx.request && !(await canSignUp())) {
        throw new APIError('FORBIDDEN', { code: 'SIGN_UP_CLOSED', message: 'SIGN_UP_CLOSED' });
      }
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

/** Who a student email goes to, as `sendToStudent` gives it to the email's builder. */
export interface StudentRecipient {
  locale: Locale;
  to: string;
  name: string;
  brand: StudentBrand;
  /** The platform's student area, e.g. `https://anna.example.com`. */
  origin: string;
}

/** One of the people who run a platform, as `sendToTeam` gives them to the email's builder. */
export interface TeamRecipient {
  locale: Locale;
  to: string;
  platform: string;
  /** The app with the creator panel. */
  origin: string;
}
const TEAM_ROLES = ['owner', 'admin'];

/**
 * A failed send as a job's error: only the SMTP error code, as SMTP errors often quote the recipient and failed jobs
 * are stored (CLAUDE.md 11).
 */
function sendFailure(what: string, error: unknown): Error {
  const code = (error as { code?: unknown } | null)?.code;
  return new Error(`Sending ${what} failed (${typeof code === 'string' ? code : 'no code'})`);
}

/** A platform's brand for its students' emails: `given` (a job's), else the app's, else the default accent. */
async function brandOf(
  config: AuthConfig,
  platform: { id: string; name: string },
  given?: StudentBrandParts | null,
): Promise<StudentBrand> {
  let parts = given ?? null;
  if (!parts && config.studentBrand) {
    try {
      parts = await config.studentBrand(platform.id);
    } catch (error) {
      // A missing brand must never stop a sign-in link; only the error's name is logged.
      console.error(
        `Looking up a platform's brand failed (${error instanceof Error ? error.name : 'unknown'})`,
      );
    }
  }
  return {
    platform: platform.name,
    color: parts?.color ?? FALLBACK_BRAND_COLOR,
    seller: parts?.seller ?? null,
  };
}

/**
 * Builds and sends without making the caller wait, so response times do not reveal whether an address has an account:
 * whatever the message needs (e.g. the platform's brand) is looked up in the background too.
 */
function sendInBackground(
  email: EmailSender,
  message: Parameters<EmailSender['send']>[0] | (() => Promise<Parameters<EmailSender['send']>[0]>),
): void {
  const built = typeof message === 'function' ? message() : Promise.resolve(message);
  built
    .then((ready) => email.send(ready))
    .catch((error: unknown) => {
      // Only the error code: SMTP messages often quote the recipient address, which is personal data.
      const code = (error as { code?: unknown } | null)?.code;
      console.error(
        `Sending an auth email failed (${typeof code === 'string' ? code : 'no code'})`,
      );
    });
}

export function createAuth(config: AuthConfig) {
  const pool = authPool(config.databaseUrl);
  const policy = config.organizationPolicy ?? onePlatformPerInstallation;
  const mayCreate = async (userId: string) =>
    policy({ userId, organizations: await countOrganizations(pool) });
  const signUpPolicy = config.signUpPolicy ?? signUpUntilPlatformExists;
  const canSignUp = async () => signUpPolicy({ organizations: await countOrganizations(pool) });
  const hosts: StudentHosts = {
    appOrigin: new URL(config.baseURL).origin,
    platformDomain: config.platformDomain?.toLowerCase(),
  };
  try {
    const auth = buildAuth(config, pool, hosts, mayCreate, canSignUp);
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
      /** Whether people may create an account themselves now, for the sign-up and login screens (ADR 0047). */
      canSignUp,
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
      /**
       * Emails every owner of the organization, each in their panel language. For server code only, best a worker job:
       * throws after trying every owner when a send fails, so the job is retried (ADR 0017). `organizationId` comes
       * from the job's context, never from a request.
       */
      sendToOwners: (options: OwnerEmailOptions) =>
        sendToOwners(
          { context: auth.$context, email: config.email, locale: config.locale ?? 'pl' },
          options,
        ),
      /** The platform whose student area is served on `host` (a request's Host), or null (ADR 0028). */
      platformOfHost: (host: string) => platformOfHost(pool, hosts, host),
      platformById: (id: string) => platformById(pool, id),
      /** Where a platform's student area lives, e.g. `http://anna.localhost:3000`. */
      studentAreaOrigin: (platform: PlatformRef) => studentAreaOrigin(hosts, platform),
      /** The member's role on a platform (`owner`, `admin`, `member`, `student`), or null. */
      memberRole: (organizationId: string, userId: string) =>
        memberRole(pool, organizationId, userId),
      /** People of a platform by id or by a search of their name and email (for the creator's student lists). */
      studentsOf: (
        organizationId: string,
        filter: { userIds?: readonly string[]; query?: string },
      ) => studentsOf(pool, organizationId, filter),
      /** A page of the platform's students, for the panel's list (ADR 0038). */
      studentPage: (organizationId: string, filter: StudentPageFilter) =>
        studentPage(pool, organizationId, filter),
      studentOf: (organizationId: string, userId: string) =>
        studentOf(pool, organizationId, userId),
      /** Whether the person signs in with a password too (mockup StudentAccount); a student may only use links. */
      hasPassword: async (userId: string): Promise<boolean> => {
        const found = await pool.query(
          'select 1 from account where "userId" = $1 and "providerId" = \'credential\' and password is not null limit 1',
          [userId],
        );
        return (found.rowCount ?? 0) > 0;
      },
      /** The link that confirms a student's deletion of their account (ADR 0041). */
      createDeletionToken: (organizationId: string, userId: string) =>
        createDeletionToken(pool, organizationId, userId),
      /** Takes back a link whose email could not be sent. */
      discardDeletionToken: (token: string) => discardDeletionToken(pool, token),
      isDeletionToken: (organizationId: string, userId: string, token: string) =>
        isDeletionToken(pool, organizationId, userId, token),
      removeStudent: (organizationId: string, userId: string) =>
        removeStudent(auth, pool, organizationId, userId),
      /**
       * Makes the person with this email a student of the platform: a new account (no password; they sign in with a
       * link) or an existing one, which keeps its name and any role it already has there. `joined`: they were not on
       * this platform before; `created` must never reach a creator (ADR 0028).
       */
      ensureStudent: async (
        organizationId: string,
        email: string,
        { name }: { name?: string | null } = {},
      ): Promise<{ userId: string; created: boolean; joined: boolean }> => {
        const ctx = await auth.$context;
        const address = email.trim().toLowerCase();
        // One plain address: the account and every email to it use it as it is.
        if (!z.email().safeParse(address).success) throw new Error('Not a valid email address');
        const found = await ctx.internalAdapter.findUserByEmail(address);
        const user =
          found?.user ??
          (await ctx.internalAdapter.createUser(
            {
              email: address,
              name: name?.trim() || address.split('@')[0] || address,
              emailVerified: false,
            },
            { method: 'admin' },
          ));
        const joined = !(await memberRole(pool, organizationId, user.id));
        if (joined) {
          await ctx.adapter.create({
            model: 'member',
            data: { organizationId, userId: user.id, role: STUDENT_ROLE, createdAt: new Date() },
          });
        }
        return { userId: user.id, created: !found, joined };
      },
      /**
       * Gives an account made from an email alone the name its owner typed; a name the account already has stays, and
       * so does that of an account with a password or a social login. Only once a payment or an emailed link stands
       * behind the name: it goes into emails to that address, and anyone may type someone else's at the checkout.
       * Never throws: access must not wait for a name.
       */
      nameNewStudent: async (userId: string, name: string): Promise<void> => {
        const typed = name.trim().slice(0, NAME_MAX_LENGTH).trim();
        if (nameProblem(typed)) return;
        try {
          await pool.query(
            `update "user" set name = $2, "updatedAt" = now()
             where id = $1 and name = split_part(email, '@', 1)
               and not exists (select 1 from account where "userId" = $1)`,
            [userId, typed],
          );
        } catch (error) {
          console.error(
            `Naming an account failed (${error instanceof Error ? error.name : 'unknown'})`,
          );
        }
      },
      /**
       * Emails a student that they have access to a course (mockup EmailWelcome), with a link that signs them in on
       * the platform; someone who also runs a platform gets the sign-in page instead. Throws when sending fails, so
       * the job that calls it is retried.
       */
      sendStudentWelcome: async ({
        organizationId,
        userId,
        courseTitle,
        accessUntil,
        timeZone = 'UTC',
        item = 'course',
        brand: given,
      }: {
        organizationId: string;
        userId: string;
        /** The course's title, or the product's (`item: 'product'`). */
        courseTitle: string;
        accessUntil: Date | null;
        timeZone?: string;
        item?: 'course' | 'product' | 'meetings';
        /** The platform's brand, read by the calling job in its tenant transaction (ADR 0036). */
        brand?: StudentBrandParts;
      }): Promise<void> => {
        const ctx = await auth.$context;
        const platform = await platformById(pool, organizationId);
        const user = await ctx.internalAdapter.findUserById(userId);
        if (!platform || !user) return;
        const origin = studentAreaOrigin(hosts, platform);
        const brand = await brandOf(config, platform, given);
        try {
          if (await mayUseMagicLink(pool, organizationId, user)) {
            await welcomeInProgress.run({ courseTitle, accessUntil, timeZone, item, brand }, () =>
              auth.api.signInMagicLink({
                body: {
                  email: user.email,
                  callbackURL: item === 'meetings' ? '/learn/bookings' : '/learn',
                  errorCallbackURL: '/learn/login',
                },
                headers: new Headers({ host: new URL(origin).host }),
              }),
            );
            return;
          }
          // Someone who also runs a platform gets the sign-in page instead of a sign-in link.
          await config.email.send(
            studentAccessEmail({
              locale: localeOf(user, config.locale),
              to: user.email,
              brand,
              name: user.name,
              url: `${origin}/learn/login`,
              title: courseTitle,
              accessUntil,
              timeZone,
              magicLink: false,
              item,
            }),
          );
        } catch (error) {
          throw sendFailure('a welcome email', error);
        }
      },

      /**
       * Emails a platform's student a message built for them (ADR 0036, e.g. the order confirmation): their language,
       * address and name, the platform's brand (the job's, else the app's) and its student area. False when the
       * platform or the person no longer exists; throws only the SMTP error code, so the calling job is retried.
       */
      sendToStudent: async ({
        organizationId,
        userId,
        brand: given,
        build,
      }: {
        organizationId: string;
        userId: string;
        brand?: StudentBrandParts;
        build: (recipient: StudentRecipient) => EmailMessage;
      }): Promise<boolean> => {
        const ctx = await auth.$context;
        const platform = await platformById(pool, organizationId);
        const user = await ctx.internalAdapter.findUserById(userId);
        if (!platform || !user || !(await isMemberOf(pool, organizationId, userId))) return false;
        const message = build({
          locale: localeOf(user, config.locale),
          to: user.email,
          name: user.name,
          brand: await brandOf(config, platform, given),
          origin: studentAreaOrigin(hosts, platform),
        });
        try {
          await config.email.send(message);
        } catch (error) {
          throw sendFailure('an email to a student', error);
        }
        return true;
      },

      /**
       * Emails the platform's owners and administrators a message built for each (ADR 0054, what funnels tell the
       * team). Throws only when nobody got it, so the calling job is retried: one address that never works must not
       * send the others the same message again and again.
       */
      sendToTeam: async ({
        organizationId,
        build,
      }: {
        organizationId: string;
        build: (recipient: TeamRecipient) => EmailMessage;
      }): Promise<void> => {
        const platform = await platformById(pool, organizationId);
        if (!platform) return;
        const found = await pool.query<{ email: string; locale: string | null }>(
          `select distinct u.id, u.email, u.locale from member m join "user" u on u.id = m."userId"
           where m."organizationId" = $1 and string_to_array(m.role, ',') && $2::text[] order by u.id`,
          [organizationId, TEAM_ROLES],
        );
        let failure: Error | null = null;
        let told = 0;
        for (const member of found.rows) {
          try {
            await config.email.send(
              build({
                locale: localeOf(member, config.locale),
                to: member.email,
                platform: platform.name,
                origin: hosts.appOrigin,
              }),
            );
            told += 1;
          } catch (error) {
            failure = sendFailure('an email to the team', error);
            console.error(failure.message);
          }
        }
        if (failure && told === 0) throw failure;
      },
    });
  } catch (error) {
    void pool.end();
    throw error;
  }
}

/** The language of a person's emails: their own, else the installation's default. */
function localeOf(user: object, fallback: Locale | undefined): Locale {
  const { locale } = user as { locale?: unknown };
  return locale === 'pl' || locale === 'en' ? locale : (fallback ?? 'pl');
}

/**
 * The base URL per request: the app's address and, with a platform domain, every platform's own address, so links
 * and cookies stay on the address a student uses (host-only cookies, ADR 0028).
 */
function baseURLOption(config: AuthConfig, hosts: StudentHosts) {
  if (!hosts.platformDomain) return config.baseURL;
  const app = new URL(config.baseURL);
  return {
    allowedHosts: [app.host, `*.${hosts.platformDomain}`],
    fallback: config.baseURL,
    protocol: app.protocol === 'https:' ? ('https' as const) : ('http' as const),
  };
}

/**
 * The platform a request came to, when the person is only a student there. `address` is any URL on the address the
 * visitor used, as Better Auth resolves it: its base URL or a link it built.
 */
async function studentPlatform(
  pool: Pool,
  hosts: StudentHosts,
  address: string | undefined,
  user: { id: string; twoFactorEnabled?: boolean | null },
): Promise<PlatformRef | null> {
  if (!address) return null;
  const platform = await platformOfHost(pool, hosts, new URL(address).host);
  return platform && (await mayUseMagicLink(pool, platform.id, user)) ? platform : null;
}

function buildAuth(
  config: AuthConfig,
  pool: Pool,
  hosts: StudentHosts,
  mayCreateOrganization: (userId: string) => Promise<boolean>,
  canSignUp: () => Promise<boolean>,
) {
  const locale = config.locale ?? 'pl';
  const schema = schemaOptions(pool);

  type MagicLinkContext = Parameters<Parameters<typeof magicLink>[0]['sendMagicLink']>[1];

  /** Emails a sign-in link (or, inside `sendStudentWelcome`, the welcome that carries it) to an eligible student. */
  async function deliverMagicLink(
    { email, url }: { email: string; url: string },
    ctx: MagicLinkContext,
  ): Promise<void> {
    const found = ctx ? await ctx.context.internalAdapter.findUserByEmail(email) : null;
    const platform = found
      ? await studentPlatform(pool, hosts, ctx?.context.baseURL, found.user)
      : null;
    if (!found || !platform) return;
    const welcome = welcomeInProgress.getStore();
    const user = found.user;
    if (welcome) {
      await config.email.send(
        studentAccessEmail({
          locale: localeOf(user, config.locale),
          to: user.email,
          brand: welcome.brand,
          name: user.name,
          url,
          title: welcome.courseTitle,
          accessUntil: welcome.accessUntil,
          timeZone: welcome.timeZone,
          magicLink: true,
          item: welcome.item ?? 'course',
        }),
      );
      return;
    }
    if (!(await takeMagicLinkSend(pool, user.email))) return;
    sendInBackground(config.email, async () =>
      studentLinkEmail('loginLink', {
        locale: localeOf(user, config.locale),
        to: user.email,
        brand: await brandOf(config, platform),
        name: user.name,
        url,
      }),
    );
  }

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
        ac: accessControl,
        roles: ROLES,
      }),
      // A student signs in with a one-time link from their email (mockup StudentLogin, ADR 0028). Accounts come only
      // from enrolments, and only students without two-step verification get links (ADR 0016).
      magicLink({
        expiresIn: MAGIC_LINK_SECONDS,
        disableSignUp: true,
        storeToken: 'hashed',
        sendMagicLink: async (link, ctx) => {
          const deliver = () => deliverMagicLink(link, ctx);
          // A welcome is awaited by its job; any other request answers at once, so its timing does not tell whether
          // the address has an account.
          if (welcomeInProgress.getStore()) return deliver();
          deliver().catch(() => console.error('Sending a sign-in link failed'));
        },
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
    baseURL: baseURLOption(config, hosts),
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
      sendResetPassword: async ({ user, url }, request) => {
        // On a platform's address, a student gets the platform's email (ADR 0028). The link has that address;
        // `request.url` has the one the server runs on.
        const platform = request ? await studentPlatform(pool, hosts, url, user) : null;
        sendInBackground(
          config.email,
          platform
            ? async () =>
                studentLinkEmail('resetPassword', {
                  locale: localeOf(user, config.locale),
                  to: user.email,
                  brand: await brandOf(config, platform),
                  name: user.name,
                  url,
                })
            : authEmail('resetPassword', { locale, to: user.email, name: user.name, url }),
        );
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // A new link only for someone who knows the password, so nobody can flood another person's inbox (ADR 0013).
      sendOnSignIn: true,
      // Off on purpose: someone may register an address they do not own; the owner who clicks the link must not
      // end up signed in to an account whose password the registrant knows (ADR 0009).
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }, request) => {
        const changing = request?.url.includes('/change-email') ?? false;
        // On a platform's address, which the link has, a student confirms their address in the platform's name
        // (ADR 0028).
        const platform = request ? await studentPlatform(pool, hosts, url, user) : null;
        await config.email.send(
          platform
            ? studentLinkEmail(changing ? 'confirmNewEmail' : 'verifyEmail', {
                locale: localeOf(user, config.locale),
                to: user.email,
                brand: await brandOf(config, platform),
                name: user.name,
                url,
              })
            : authEmail(changing ? 'confirmNewEmail' : 'verifyEmail', {
                locale,
                to: user.email,
                name: user.name,
                url,
              }),
        );
      },
    },
    ...(config.google ? { socialProviders: { google: config.google } } : {}),
    account: {
      encryptOAuthTokens: true,
      // Google never joins an existing account with the same address on its own: whoever registered that address
      // may know its password. Linking happens on purpose from the account screen (ADR 0013).
      accountLinking: { disableImplicitLinking: true },
    },
    hooks: {
      before: accountRules(new URL(config.baseURL), pool, canSignUp),
      after: createAuthMiddleware(async (ctx) => {
        await requireSecondFactorAfterSocialSignIn(ctx);
        // Someone with the session asked to move the account to another address: tell the current one, so a
        // takeover does not go unnoticed (PLAN 1.7). Better Auth answers the same when the new address is taken.
        if (ctx.path !== '/change-email' || ctx.context.returned instanceof APIError) return;
        const session = await getSessionFromCtx(ctx);
        const newEmail = (ctx.body as { newEmail?: unknown } | undefined)?.newEmail;
        if (!session || typeof newEmail !== 'string') return;
        const { user } = session;
        const platform = await studentPlatform(pool, hosts, ctx.context.baseURL, user);
        sendInBackground(
          config.email,
          platform
            ? async () =>
                emailChangeEmail({
                  locale: localeOf(user, config.locale),
                  to: user.email,
                  brand: await brandOf(config, platform),
                  name: user.name,
                  newEmail,
                })
            : authEmail('emailChangeRequested', {
                locale,
                to: user.email,
                name: user.name,
                newEmail,
              }),
        );
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // "Continue with Google" makes no new account while sign-up is closed (ADR 0047); Better Auth then sends the
          // person back with `error=unable_to_create_user`.
          before: async (_user, context) => {
            if (!context?.path?.startsWith(OAUTH_CALLBACK)) return undefined;
            return context.request && mayCreateFromOAuth.has(context.request) ? undefined : false;
          },
        },
      },
      session: {
        create: {
          // A new session starts in the user's organization (= tenant), so tenant data is available right away.
          before: async (session, context) => {
            // A sign-in link only signs in a student without two-step verification (ADR 0016, 0028), even when
            // that changed after it was sent.
            if (context?.path === '/magic-link/verify') {
              const user = await context.context.internalAdapter.findUserById(session.userId);
              const platform =
                user && (await studentPlatform(pool, hosts, context.context.baseURL, user));
              if (!platform) return false;
            }
            if (session.activeOrganizationId || !context) return undefined;
            // The oldest membership, so the starting tenant is the same on every sign-in; a platform the person runs
            // comes before one where they are only a student.
            const memberships = await context.context.adapter.findMany<{
              organizationId: string;
              role: string;
            }>({
              model: 'member',
              where: [{ field: 'userId', value: session.userId }],
              sortBy: { field: 'createdAt', direction: 'asc' },
            });
            const membership =
              memberships.find((each) => each.role !== STUDENT_ROLE) ?? memberships[0];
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
