import { p } from '@mikro-orm/core';
import type { EntityManager, MikroORM } from '@mikro-orm/postgresql';

/** Database role every tenant transaction runs as. It cannot log in and cannot bypass RLS (ADR 0008). */
export const APP_ROLE = 'openeduro_app';

/** Session variable read by the RLS policies of tenant-scoped tables. */
export const TENANT_SETTING = 'app.tenant_id';

const TENANT_FILTER = 'tenant';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Properties every tenant-scoped entity spreads into its `properties`. */
export const tenantProperties = {
  tenantId: p.uuid().index(),
};

/**
 * Options every tenant-scoped entity spreads into `defineEntity()`: a default `tenant` filter that MikroORM
 * also compiles into a PostgreSQL RLS policy on `tenant_id`, with RLS forced for the table owner too.
 */
export const tenantScoped = {
  rowLevelSecurity: 'force',
  filters: {
    [TENANT_FILTER]: {
      name: TENANT_FILTER,
      cond: (args: { tenantId?: string }) => {
        // Fail closed: a missing tenant id must never turn into "no filter" or "tenant_id is null".
        if (!args.tenantId) {
          throw new Error('No tenant context: access tenant-scoped data only inside withTenant()');
        }
        return { tenantId: args.tenantId };
      },
      default: true,
      rls: { setting: TENANT_SETTING },
    },
  },
} as const;

export function assertTenantId(tenantId: string): void {
  if (!UUID.test(tenantId)) {
    throw new TypeError('tenantId must be a UUID');
  }
}

/**
 * Runs `work` in one transaction scoped to `tenantId`: the ORM filters by tenant, the transaction runs as
 * {@link APP_ROLE}, and PostgreSQL RLS rejects every row of other tenants. Never query business data outside it.
 */
export async function withTenant<T>(
  orm: MikroORM,
  tenantId: string,
  work: (em: EntityManager) => Promise<T>,
): Promise<T> {
  assertTenantId(tenantId);
  // Never inherit filter params or session state from an ambient RequestContext.
  const em = orm.em.fork({ disableContextResolution: true });
  em.setFilterParams(TENANT_FILTER, { tenantId });
  em.setSessionContext({ role: APP_ROLE });
  return em.transactional(work);
}
