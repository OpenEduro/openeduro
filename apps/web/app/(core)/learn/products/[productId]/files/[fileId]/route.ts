import { withTenant } from '@openeduro/db';
import { fileUrl } from '@openeduro/files';
import { productFileForStudent } from '@openeduro/products';
import { getOrm } from '../../../../../../../lib/db';
import { getStorage } from '../../../../../../../lib/media';
import { studentVisitor } from '../../../../../../../lib/student-platform';

/**
 * A file of a product the signed-in student has (PLAN 3 products, D6): a short-lived signed link to storage, made
 * per click (invariant 11). Anyone else, or a file of no such product, is not found.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ productId: string; fileId: string }> },
): Promise<Response> {
  const visit = await studentVisitor();
  // Signed in, and one of the platform's people (as the student area asks).
  if (visit.status !== 'signed-in' || !visit.role) return new Response(null, { status: 404 });
  const { productId, fileId } = await params;
  const tenantId = visit.area.platform.id;
  const url = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const file = await productFileForStudent(context, productId, fileId, visit.session.user.id);
    return file ? fileUrl(context, getStorage(), file) : null;
  });
  if (!url) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 303,
    headers: { location: url, 'cache-control': 'no-store' },
  });
}
