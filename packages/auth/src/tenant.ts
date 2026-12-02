/** The tenant of a session: its active organization (organization = tenant, ADR 0002 and 0009). */
export function tenantIdOf(
  session: { session?: { activeOrganizationId?: string | null } } | null | undefined,
): string | null {
  return session?.session?.activeOrganizationId ?? null;
}
