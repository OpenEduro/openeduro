import type { Auth } from './auth';

export interface ListedSession {
  id: string;
  userAgent: string | null;
  lastActiveAt: Date;
  /** The session the request came with. */
  current: boolean;
}

/** The account screen shows this many sessions: the current one and the most recently active others. */
export const MAX_LISTED_SESSIONS = 20;

interface StoredSession {
  id: string;
  userAgent?: string | null;
  updatedAt: Date;
}

/**
 * The user's active sessions for the account screen: the current one first, then the others by latest activity.
 * Read on the server: Better Auth's `/list-sessions` returns session tokens to the browser and needs a fresh
 * session (PLAN 1.7). Its own listing stops at 100 sessions in no particular order, so the current one could be
 * missing.
 */
export async function listUserSessions(
  auth: Auth,
  userId: string,
  currentSessionId: string,
): Promise<ListedSession[]> {
  const ctx = await auth.$context;
  const active = [
    { field: 'userId', value: userId },
    { field: 'expiresAt', value: new Date(), operator: 'gt' as const },
  ];
  const [current, newest] = await Promise.all([
    ctx.adapter.findOne<StoredSession>({
      model: 'session',
      where: [{ field: 'id', value: currentSessionId }, ...active],
    }),
    ctx.adapter.findMany<StoredSession>({
      model: 'session',
      where: active,
      sortBy: { field: 'updatedAt', direction: 'desc' },
      limit: MAX_LISTED_SESSIONS,
    }),
  ]);
  const others = newest.filter((session) => session.id !== currentSessionId);
  const listed = current ? [current, ...others.slice(0, MAX_LISTED_SESSIONS - 1)] : others;
  return listed.map((session) => ({
    id: session.id,
    userAgent: session.userAgent ?? null,
    lastActiveAt: new Date(session.updatedAt),
    current: session.id === currentSessionId,
  }));
}

/**
 * The accounts side of deleting a platform (ADR 0015): every member who belongs to no other organization (their
 * sessions, sign-in methods and 2FA go with them), then the organization with its members and invitations. The
 * organization goes last, so a run that fails half-way finds the remaining members again on the retry.
 */
export async function deletePlatformAccounts(auth: Auth, organizationId: string): Promise<void> {
  const ctx = await auth.$context;
  const byOrganization = [{ field: 'organizationId', value: organizationId }];
  const members = await ctx.adapter.findMany<{ userId: string }>({
    model: 'member',
    where: byOrganization,
  });
  for (const userId of new Set(members.map((member) => member.userId))) {
    const elsewhere = await ctx.adapter.count({
      model: 'member',
      where: [
        { field: 'userId', value: userId },
        { field: 'organizationId', value: organizationId, operator: 'ne' },
      ],
    });
    if (elsewhere === 0) await ctx.internalAdapter.deleteUser(userId);
  }
  await ctx.adapter.deleteMany({ model: 'invitation', where: byOrganization });
  await ctx.adapter.deleteMany({ model: 'member', where: byOrganization });
  // People who stay (members of another organization) must not keep the deleted one active.
  await ctx.adapter.updateMany({
    model: 'session',
    where: [{ field: 'activeOrganizationId', value: organizationId }],
    update: { activeOrganizationId: null },
  });
  await ctx.adapter.delete({
    model: 'organization',
    where: [{ field: 'id', value: organizationId }],
  });
}
