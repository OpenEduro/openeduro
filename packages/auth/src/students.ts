import type { StudentBrand } from '@openeduro/email';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool } from 'pg';
import { platformAddressProblem } from './rules';

/** A platform (organization = tenant) as the student area knows it. */
export interface PlatformRef {
  id: string;
  name: string;
  slug: string;
}

/** A person of a platform, for the creator's lists (names and emails stay in the `auth` schema, ADR 0009). */
export interface StudentProfile {
  userId: string;
  name: string;
  email: string;
}

/** A student of the platform, with when they became one. */
export interface PlatformStudent extends StudentProfile {
  joinedAt: Date;
}

export const STUDENT_ROLE = 'student';
/** A magic link lives 15 minutes (mockups StudentLogin, EmailLoginLink). */
export const MAGIC_LINK_SECONDS = 15 * 60;
/** At most this many sign-in links to one address in a window, so nobody can flood a mailbox (ADR 0009 follow-up). */
export const MAGIC_LINK_SENDS_PER_WINDOW = 3;
const THROTTLE_PREFIX = 'magic-link-sent:';
const MAX_LISTED = 500;
const MAX_QUERY_LENGTH = 100;

/** What a welcome email says; set around the magic link it carries (`sendStudentWelcome`). */
export interface WelcomeEmail {
  courseTitle: string;
  accessUntil: Date | null;
  timeZone: string;
  item?: 'course' | 'product' | 'meetings';
  /** The platform's brand, resolved before the link is made (ADR 0036). */
  brand: StudentBrand;
}

/** The welcome being sent by this call chain, if any: a request from outside can never set it. */
export const welcomeInProgress = new AsyncLocalStorage<WelcomeEmail>();

/**
 * Student areas live at `<address>.<platformDomain>` when PLATFORM_DOMAIN is set; the app's own address serves the
 * installation's only platform, so a self-hosted install needs no wildcard DNS (ADR 0028).
 */
export interface StudentHosts {
  appOrigin: string;
  platformDomain?: string;
}

const FIELDS = 'id, name, slug';

/** The address label of `host` under the platform domain, or null. */
function addressOf(host: string, platformDomain: string | undefined): string | null {
  if (!platformDomain) return null;
  const suffix = `.${platformDomain.toLowerCase()}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return platformAddressProblem(label) === null ? label : null;
}

/** The platform served on `host`, or null. */
export async function platformOfHost(
  pool: Pool,
  hosts: StudentHosts,
  rawHost: string,
): Promise<PlatformRef | null> {
  const host = rawHost.trim().toLowerCase();
  if (!host) return null;
  if (host === new URL(hosts.appOrigin).host) {
    const only = await pool.query<PlatformRef>(`select ${FIELDS} from organization limit 2`);
    return only.rows.length === 1 ? (only.rows[0] ?? null) : null;
  }
  const address = addressOf(host, hosts.platformDomain);
  if (!address) return null;
  const found = await pool.query<PlatformRef>(
    `select ${FIELDS} from organization where slug = $1`,
    [address],
  );
  return found.rows[0] ?? null;
}

export async function platformById(pool: Pool, id: string): Promise<PlatformRef | null> {
  const found = await pool.query<PlatformRef>(`select ${FIELDS} from organization where id = $1`, [
    id,
  ]);
  return found.rows[0] ?? null;
}

/** Where a platform's student area lives: its own address, or the app's when there is no platform domain. */
export function studentAreaOrigin(hosts: StudentHosts, platform: PlatformRef): string {
  if (!hosts.platformDomain) return hosts.appOrigin;
  const { protocol } = new URL(hosts.appOrigin);
  return `${protocol}//${platform.slug}.${hosts.platformDomain}`;
}

export async function memberRole(
  pool: Pool,
  organizationId: string,
  userId: string,
): Promise<string | null> {
  const found = await pool.query<{ role: string }>(
    'select role from member where "organizationId" = $1 and "userId" = $2',
    [organizationId, userId],
  );
  return found.rows[0]?.role ?? null;
}

/**
 * Whether a sign-in link may be emailed to this account for this platform: a student there, with no other role on
 * any platform (people who run a platform sign in with their password and two-step verification, ADR 0016) and
 * without two-step verification.
 */
export async function mayUseMagicLink(
  pool: Pool,
  organizationId: string,
  user: { id: string; twoFactorEnabled?: boolean | null },
): Promise<boolean> {
  if (user.twoFactorEnabled) return false;
  const roles = await pool.query<{ organizationId: string; role: string }>(
    'select "organizationId", role from member where "userId" = $1',
    [user.id],
  );
  return (
    roles.rows.some((row) => row.organizationId === organizationId) &&
    roles.rows.every((row) => row.role === STUDENT_ROLE)
  );
}

/** Whether the person belongs to the platform, as a student or one of its team (ADR 0036: a platform emails only its own). */
export async function isMemberOf(
  pool: Pool,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  const found = await pool.query(
    'select 1 from member where "organizationId" = $1 and "userId" = $2 limit 1',
    [organizationId, userId],
  );
  return (found.rowCount ?? 0) > 0;
}

/**
 * Records a sign-in link sent to `email`; false when the address had its share in the window. Requests for one address
 * wait for each other (a transaction lock), so simultaneous ones cannot all pass the count.
 */
export async function takeMagicLinkSend(
  pool: Pool,
  email: string,
  now = new Date(),
): Promise<boolean> {
  const identifier = `${THROTTLE_PREFIX}${email.toLowerCase()}`;
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [identifier]);
    const sent = await client.query<{ count: number }>(
      'select count(*)::int as count from verification where identifier = $1 and "expiresAt" > $2',
      [identifier, now],
    );
    const allowed = (sent.rows[0]?.count ?? 0) < MAGIC_LINK_SENDS_PER_WINDOW;
    if (allowed) {
      await client.query(
        'insert into verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") values (gen_random_uuid(), $1, $2, $3, $4, $4)',
        [identifier, 'sent', new Date(now.getTime() + MAGIC_LINK_SECONDS * 1000), now],
      );
    }
    await client.query('commit');
    return allowed;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** The person's roles on every platform, with each platform's address. */
export async function rolesOf(
  pool: Pool,
  userId: string,
): Promise<{ organizationId: string; slug: string; role: string }[]> {
  const rows = await pool.query<{ organizationId: string; slug: string; role: string }>(
    'select m."organizationId", o.slug, m.role from member m join organization o on o.id = m."organizationId" where m."userId" = $1',
    [userId],
  );
  return rows.rows;
}

/** `query` as plain text for ILIKE: `%`, `_` and `\` lose their meaning. */
const contains = (query: string) => `%${query.replace(/[\\%_]/g, '\\$&')}%`;

/** People of a platform by id, or whose name or email contains `query`. */
export async function studentsOf(
  pool: Pool,
  organizationId: string,
  { userIds, query }: { userIds?: readonly string[]; query?: string },
): Promise<StudentProfile[]> {
  const params: unknown[] = [organizationId];
  const filters: string[] = [];
  if (userIds) {
    if (userIds.length === 0) return [];
    params.push([...userIds]);
    filters.push(`u.id = any($${params.length}::uuid[])`);
  }
  const text = query?.trim().slice(0, MAX_QUERY_LENGTH);
  if (text) {
    params.push(contains(text));
    filters.push(`(u.name ilike $${params.length} or u.email ilike $${params.length})`);
  }
  const rows = await pool.query<StudentProfile>(
    `select u.id as "userId", u.name, u.email from member m join "user" u on u.id = m."userId"
     where m."organizationId" = $1 ${filters.map((filter) => `and ${filter}`).join(' ')}
     order by u.name, u.id limit ${MAX_LISTED}`,
    params,
  );
  return rows.rows;
}

export interface StudentPageFilter {
  /** Part of a name or an email. */
  query?: string;
  /** Students a search elsewhere found (by tag), added to those `query` finds. */
  orUserIds?: readonly string[];
  /** Only these students, or all but these: who was active is known elsewhere. */
  onlyUserIds?: readonly string[];
  exceptUserIds?: readonly string[];
  page: number;
  pageSize: number;
}

const STUDENT_FROM = 'from member m join "user" u on u.id = m."userId"';
const STUDENT_COLUMNS = 'u.id as "userId", u.name, u.email, m."createdAt" as "joinedAt"';

/**
 * A page of the platform's students (members with the role `student`), the newest first (ADR 0038). The modules keep
 * the rest of what a list filters by, so it comes in as ids.
 */
export async function studentPage(
  pool: Pool,
  organizationId: string,
  { query, orUserIds = [], onlyUserIds, exceptUserIds, page, pageSize }: StudentPageFilter,
): Promise<{ students: PlatformStudent[]; total: number }> {
  const params: unknown[] = [organizationId, STUDENT_ROLE];
  const param = (value: unknown) => `$${params.push(value)}`;
  const filters = ['m."organizationId" = $1', 'm.role = $2'];
  const text = query?.trim().slice(0, MAX_QUERY_LENGTH);
  if (text) {
    const like = param(contains(text));
    const ids = param([...orUserIds]);
    filters.push(`(u.name ilike ${like} or u.email ilike ${like} or u.id = any(${ids}::uuid[]))`);
  }
  if (onlyUserIds) filters.push(`u.id = any(${param([...onlyUserIds])}::uuid[])`);
  if (exceptUserIds) filters.push(`u.id <> all(${param([...exceptUserIds])}::uuid[])`);
  const where = `where ${filters.join(' and ')}`;
  const counted = await pool.query<{ total: number }>(
    `select count(*)::int as total ${STUDENT_FROM} ${where}`,
    params,
  );
  const limit = param(pageSize);
  const offset = param((page - 1) * pageSize);
  const found = await pool.query<PlatformStudent>(
    `select ${STUDENT_COLUMNS} ${STUDENT_FROM} ${where}
     order by m."createdAt" desc, u.id limit ${limit} offset ${offset}`,
    params,
  );
  return { students: found.rows, total: counted.rows[0]?.total ?? 0 };
}

/** One student of the platform; null for its team, another platform's student or an id that is none. */
export async function studentOf(
  pool: Pool,
  organizationId: string,
  userId: string,
): Promise<PlatformStudent | null> {
  const found = await pool.query<PlatformStudent>(
    `select ${STUDENT_COLUMNS} ${STUDENT_FROM}
     where m."organizationId" = $1 and m.role = $2 and u.id::text = $3`,
    [organizationId, STUDENT_ROLE, userId],
  );
  return found.rows[0] ?? null;
}
