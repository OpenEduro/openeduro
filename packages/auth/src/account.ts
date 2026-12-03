import type { Auth } from './auth';

export interface ListedSession {
  id: string;
  userAgent: string | null;
  lastActiveAt: Date;
  /** The session the request came with. */
  current: boolean;
}

/**
 * The user's active sessions for the account screen, newest activity first. Read on the server: Better Auth's
 * `/list-sessions` returns session tokens to the browser and needs a fresh session (PLAN 1.7).
 */
export async function listUserSessions(
  auth: Auth,
  userId: string,
  currentSessionId: string,
): Promise<ListedSession[]> {
  const ctx = await auth.$context;
  const now = Date.now();
  const sessions = await ctx.internalAdapter.listSessions(userId);
  return sessions
    .filter((session) => new Date(session.expiresAt).getTime() > now)
    .map((session) => ({
      id: session.id,
      userAgent: session.userAgent ?? null,
      lastActiveAt: new Date(session.updatedAt),
      current: session.id === currentSessionId,
    }))
    .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
}

/**
 * The accounts side of deleting a platform (ADR 0015): the organization with its members and invitations, then
 * every former member who belongs to no other organization (their sessions, sign-in methods and 2FA go with them).
 * Safe to run again: a second run finds nothing left.
 */
export async function deletePlatformAccounts(auth: Auth, organizationId: string): Promise<void> {
  const ctx = await auth.$context;
  const byOrganization = [{ field: 'organizationId', value: organizationId }];
  const members = await ctx.adapter.findMany<{ userId: string }>({
    model: 'member',
    where: byOrganization,
  });
  await ctx.adapter.deleteMany({ model: 'invitation', where: byOrganization });
  await ctx.adapter.deleteMany({ model: 'member', where: byOrganization });
  await ctx.adapter.delete({
    model: 'organization',
    where: [{ field: 'id', value: organizationId }],
  });
  // People who stay (members of another organization) must not keep the deleted one active.
  await ctx.adapter.updateMany({
    model: 'session',
    where: [{ field: 'activeOrganizationId', value: organizationId }],
    update: { activeOrganizationId: null },
  });
  for (const userId of new Set(members.map((member) => member.userId))) {
    const elsewhere = await ctx.adapter.count({
      model: 'member',
      where: [{ field: 'userId', value: userId }],
    });
    if (elsewhere === 0) await ctx.internalAdapter.deleteUser(userId);
  }
}
