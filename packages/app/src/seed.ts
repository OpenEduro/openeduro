import type { MikroORM } from '@mikro-orm/postgresql';
import { seedDemo, type Auth } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { setOverride } from '@openeduro/i18n';

/** Shows a tenant's own wording on the placeholder home page (ADR 0011). */
export const DEMO_OVERRIDE = {
  locale: 'pl',
  namespace: 'web',
  key: 'home.tagline',
  value: 'Akademia Anny: kursy, które zmieniają nawyki.',
};

/** `pnpm db:seed`: the demo tenant "Akademia Anny" (ADR 0009) and its demo data from the installed modules. */
export async function seedAll(auth: Auth, orm: MikroORM): Promise<{ created: boolean }> {
  const { organizationId, created } = await seedDemo(auth);
  await withTenant(orm, organizationId, (em) =>
    setOverride({ em, tenantId: organizationId }, DEMO_OVERRIDE),
  );
  return { created };
}
