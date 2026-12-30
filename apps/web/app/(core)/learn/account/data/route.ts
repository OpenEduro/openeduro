import { studentData } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getOrm } from '../../../../../lib/db';
import { currentLearner } from '../../../../../lib/learning';

export const dynamic = 'force-dynamic';

/** "Pobierz dane": a JSON copy of what the platform keeps about the signed-in student (ADR 0041). */
export async function GET(): Promise<Response> {
  const learner = await currentLearner();
  if (!learner) return new Response(null, { status: 404 });
  const { user, area } = learner;
  const tenantId = area.platform.id;
  const data = await withTenant(await getOrm(), tenantId, (em) =>
    studentData({ em, tenantId }, user.id),
  );
  const copy = {
    exportedAt: new Date().toISOString(),
    platform: area.platform.name,
    account: { name: user.name, email: user.email },
    ...data,
  };
  return new Response(JSON.stringify(copy, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${area.platform.slug}-data.json"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
