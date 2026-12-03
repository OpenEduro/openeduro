import type { TenantContext } from './module';
import type { Registry } from './registry';

/**
 * Deletes the tenant's rows from every tenant-scoped entity of the installed modules (ADR 0015): a new module's
 * tables are covered without extra code. Dependent modules go first, as the registry lists modules by dependency.
 * Run it inside `withTenant()`; RLS keeps it to that tenant either way.
 */
export async function deleteTenantData(context: TenantContext, registry: Registry): Promise<void> {
  for (const entity of [...registry.entities].reverse()) {
    if (!('tenantId' in entity.meta.properties)) continue;
    await context.em.nativeDelete(entity, { tenantId: context.tenantId });
  }
}
