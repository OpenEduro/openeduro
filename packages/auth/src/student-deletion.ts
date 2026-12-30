import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { AuthInstance } from './auth';
import { STUDENT_ROLE, memberRole } from './students';

// A student deletes their account on a platform (mockup StudentAccount, ADR 0041): the link that confirms it, and the
// accounts' side of the deletion. The modules' rows are the app's.

export const STUDENT_DELETION_SECONDS = 60 * 60;
/** At most this many links to one person in a window, so nobody can flood a mailbox. */
const LINKS_PER_WINDOW = 3;
const PREFIX = 'student-deletion:';

/** Only the token's hash is stored. */
const identifierOf = (token: string) =>
  `${PREFIX}${createHash('sha256').update(token).digest('hex')}`;
const valueOf = (organizationId: string, userId: string) => `${organizationId}:${userId}`;

/** A new one-time token for the person on the platform, or null when they had their share in the window. */
export async function createDeletionToken(
  pool: Pool,
  organizationId: string,
  userId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const value = valueOf(organizationId, userId);
  const token = randomBytes(32).toString('base64url');
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${PREFIX}${value}`,
    ]);
    const sent = await client.query<{ count: number }>(
      'select count(*)::int as count from verification where value = $1 and identifier like $2 and "expiresAt" > $3',
      [value, `${PREFIX}%`, now],
    );
    const allowed = (sent.rows[0]?.count ?? 0) < LINKS_PER_WINDOW;
    if (allowed) {
      await client.query(
        'insert into verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") values (gen_random_uuid(), $1, $2, $3, $4, $4)',
        [
          identifierOf(token),
          value,
          new Date(now.getTime() + STUDENT_DELETION_SECONDS * 1000),
          now,
        ],
      );
    }
    await client.query('commit');
    return allowed ? token : null;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** Takes back a link that could not be sent, so that it does not count. */
export async function discardDeletionToken(pool: Pool, token: string): Promise<void> {
  await pool.query('delete from verification where identifier = $1', [identifierOf(token)]);
}

/** Whether the token still confirms the deletion of this person's account on this platform. */
export async function isDeletionToken(
  pool: Pool,
  organizationId: string,
  userId: string,
  token: string,
  now: Date = new Date(),
): Promise<boolean> {
  const found = await pool.query(
    'select 1 from verification where identifier = $1 and value = $2 and "expiresAt" > $3',
    [identifierOf(token), valueOf(organizationId, userId), now],
  );
  return (found.rowCount ?? 0) > 0;
}

/**
 * Takes the student off the platform; the account, with its sessions and sign-in methods, goes too when they belong to
 * no other one. Refuses anyone who is not a student there. The links sent for it stop working.
 */
export async function removeStudent(
  auth: { $context: AuthInstance['$context'] },
  pool: Pool,
  organizationId: string,
  userId: string,
): Promise<void> {
  if ((await memberRole(pool, organizationId, userId)) !== STUDENT_ROLE) {
    throw new Error('Only a student can be removed');
  }
  const ctx = await auth.$context;
  await pool.query('delete from verification where value = $1 and identifier like $2', [
    valueOf(organizationId, userId),
    `${PREFIX}%`,
  ]);
  const elsewhere = await pool.query(
    'select 1 from member where "userId" = $1 and "organizationId" <> $2 limit 1',
    [userId, organizationId],
  );
  if ((elsewhere.rowCount ?? 0) === 0) {
    await ctx.internalAdapter.deleteUser(userId);
    return;
  }
  await pool.query('delete from member where "userId" = $1 and "organizationId" = $2', [
    userId,
    organizationId,
  ]);
  // Their other sessions must not keep a platform they left active.
  await pool.query(
    'update session set "activeOrganizationId" = null where "userId" = $1 and "activeOrganizationId" = $2',
    [userId, organizationId],
  );
}
